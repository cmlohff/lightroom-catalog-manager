use std::collections::HashMap;
use std::io::{self, Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Standardized error sentinel returned when an operation is cancelled by the user.
pub const OPERATION_CANCELLED: &str = "OPERATION_CANCELLED";

/// Checks whether the cooperative cancellation flag has been raised.
pub fn check_cancelled(cancel_flag: &AtomicBool) -> Result<(), String> {
    if cancel_flag.load(Ordering::Relaxed) {
        Err(OPERATION_CANCELLED.to_string())
    } else {
        Ok(())
    }
}

/// Returns `true` if an `io::Error` was raised due to cooperative cancellation.
pub fn is_cancelled_io_err(err: &io::Error) -> bool {
    err.kind() == io::ErrorKind::Interrupted && err.to_string().contains(OPERATION_CANCELLED)
}

/// Maps an `io::Error` into either the clean `OPERATION_CANCELLED` sentinel or a contextual message.
pub fn map_io_err(context: &str, err: io::Error) -> String {
    if is_cancelled_io_err(&err) {
        OPERATION_CANCELLED.to_string()
    } else {
        format!("{}: {}", context, err)
    }
}

/// Thread-safe registry tracking active long-running operations and their cancellation flags.
#[derive(Clone, Default)]
pub struct OperationRegistry {
    flags: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
}

impl OperationRegistry {
    /// Registers a new operation ID and returns its cancel flag + an RAII guard that
    /// automatically unregisters the ID when dropped.
    pub fn register(&self, op_id: impl Into<String>) -> (Arc<AtomicBool>, OperationGuard) {
        let op_id = op_id.into();
        let flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut map) = self.flags.lock() {
            map.insert(op_id.clone(), Arc::clone(&flag));
        }
        let guard = OperationGuard {
            registry: self.clone(),
            op_id,
        };
        (flag, guard)
    }

    /// Signals cancellation for the given operation ID. Returns `true` if found.
    pub fn cancel(&self, op_id: &str) -> bool {
        if let Ok(map) = self.flags.lock() {
            if let Some(flag) = map.get(op_id) {
                flag.store(true, Ordering::SeqCst);
                return true;
            }
        }
        false
    }

    /// Unregisters an operation ID.
    pub fn unregister(&self, op_id: &str) {
        if let Ok(mut map) = self.flags.lock() {
            map.remove(op_id);
        }
    }

    /// Returns whether an operation ID is currently registered (useful for tests/diagnostics).
    pub fn contains(&self, op_id: &str) -> bool {
        self.flags
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .contains_key(op_id)
    }

    /// Returns `true` if any long-running operation is currently active.
    pub fn has_active(&self) -> bool {
        !self
            .flags
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_empty()
    }
}

/// RAII guard that automatically unregisters an operation from `OperationRegistry` on drop.
pub struct OperationGuard {
    registry: OperationRegistry,
    op_id: String,
}

impl Drop for OperationGuard {
    fn drop(&mut self) {
        self.registry.unregister(&self.op_id);
    }
}

fn compute_rate_mb_s(bytes_processed: u64, elapsed: Duration) -> f32 {
    let secs = elapsed.as_secs_f32();
    if secs >= 0.01 {
        (bytes_processed as f32 / (1024.0 * 1024.0)) / secs
    } else {
        0.0
    }
}

/// Streaming `Read` adapter that tracks byte-level progress, computes throughput (MB/s),
/// throttles progress callbacks to every 100ms (plus a final emission on EOF/finish),
/// and aborts immediately when `cancel_flag` is set.
pub struct ProgressReader<'a, R, F>
where
    R: Read,
    F: FnMut(u64, u64, f32),
{
    inner: R,
    bytes_processed: u64,
    total_bytes: u64,
    start_time: Instant,
    last_update: Instant,
    throttle: Duration,
    cancel_flag: &'a AtomicBool,
    on_progress: F,
    final_emitted: bool,
}

impl<'a, R, F> ProgressReader<'a, R, F>
where
    R: Read,
    F: FnMut(u64, u64, f32),
{
    pub fn new(inner: R, total_bytes: u64, cancel_flag: &'a AtomicBool, on_progress: F) -> Self {
        let now = Instant::now();
        Self {
            inner,
            bytes_processed: 0,
            total_bytes,
            start_time: now,
            last_update: now,
            throttle: Duration::from_millis(100),
            cancel_flag,
            on_progress,
            final_emitted: false,
        }
    }

    pub fn bytes_processed(&self) -> u64 {
        self.bytes_processed
    }

    pub fn emit_final(&mut self) {
        if !self.final_emitted {
            self.final_emitted = true;
            let rate = compute_rate_mb_s(self.bytes_processed, self.start_time.elapsed());
            (self.on_progress)(self.bytes_processed, self.total_bytes, rate);
        }
    }

    pub fn into_inner(mut self) -> R {
        self.emit_final();
        self.inner
    }
}

impl<'a, R, F> Read for ProgressReader<'a, R, F>
where
    R: Read,
    F: FnMut(u64, u64, f32),
{
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.cancel_flag.load(Ordering::Relaxed) {
            return Err(io::Error::new(
                io::ErrorKind::Interrupted,
                OPERATION_CANCELLED,
            ));
        }

        let n = self.inner.read(buf)?;
        if n == 0 {
            self.emit_final();
            return Ok(0);
        }

        self.bytes_processed += n as u64;
        let now = Instant::now();
        if now.duration_since(self.last_update) >= self.throttle {
            self.last_update = now;
            let rate = compute_rate_mb_s(self.bytes_processed, self.start_time.elapsed());
            (self.on_progress)(self.bytes_processed, self.total_bytes, rate);
        }
        Ok(n)
    }
}

/// Streaming `Write` adapter that tracks byte-level progress, computes throughput (MB/s),
/// throttles progress callbacks to every 100ms (plus a final emission via `emit_final`/`into_inner`),
/// and aborts immediately when `cancel_flag` is set.
pub struct ProgressWriter<'a, W, F>
where
    W: Write,
    F: FnMut(u64, u64, f32),
{
    inner: W,
    bytes_processed: u64,
    total_bytes: u64,
    start_time: Instant,
    last_update: Instant,
    throttle: Duration,
    cancel_flag: &'a AtomicBool,
    on_progress: F,
    final_emitted: bool,
}

impl<'a, W, F> ProgressWriter<'a, W, F>
where
    W: Write,
    F: FnMut(u64, u64, f32),
{
    pub fn new(inner: W, total_bytes: u64, cancel_flag: &'a AtomicBool, on_progress: F) -> Self {
        let now = Instant::now();
        Self {
            inner,
            bytes_processed: 0,
            total_bytes,
            start_time: now,
            last_update: now,
            throttle: Duration::from_millis(100),
            cancel_flag,
            on_progress,
            final_emitted: false,
        }
    }

    pub fn bytes_processed(&self) -> u64 {
        self.bytes_processed
    }

    pub fn emit_final(&mut self) {
        if !self.final_emitted {
            self.final_emitted = true;
            let rate = compute_rate_mb_s(self.bytes_processed, self.start_time.elapsed());
            (self.on_progress)(self.bytes_processed, self.total_bytes, rate);
        }
    }

    pub fn into_inner(mut self) -> W {
        self.emit_final();
        self.inner
    }
}

impl<'a, W, F> Write for ProgressWriter<'a, W, F>
where
    W: Write,
    F: FnMut(u64, u64, f32),
{
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        if self.cancel_flag.load(Ordering::Relaxed) {
            return Err(io::Error::new(
                io::ErrorKind::Interrupted,
                OPERATION_CANCELLED,
            ));
        }

        let n = self.inner.write(buf)?;
        self.bytes_processed += n as u64;
        let now = Instant::now();
        if now.duration_since(self.last_update) >= self.throttle {
            self.last_update = now;
            let rate = compute_rate_mb_s(self.bytes_processed, self.start_time.elapsed());
            (self.on_progress)(self.bytes_processed, self.total_bytes, rate);
        }
        Ok(n)
    }

    fn flush(&mut self) -> io::Result<()> {
        if self.cancel_flag.load(Ordering::Relaxed) {
            return Err(io::Error::new(
                io::ErrorKind::Interrupted,
                OPERATION_CANCELLED,
            ));
        }
        self.inner.flush()
    }
}
