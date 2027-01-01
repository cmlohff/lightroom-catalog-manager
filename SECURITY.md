# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in **Lightroom Catalog Manager**, please **do not** open a public GitHub issue. Instead, report it privately via **GitHub Security Advisories** (`Security` → `Advisories` → `Report a vulnerability` on this repository).

Please include:
- A description of the vulnerability and its potential impact.
- Steps to reproduce or a minimal proof of concept.
- Your application version and Windows version.

## Data Safety Notice

Lightroom Catalog Manager performs local and NAS file operations, archive extraction, and SQLite transactions against Adobe Lightroom Classic (`.lrcat`) catalogs. While the app enforces process/lock guards, SQLite integrity checks, pre-remap backups, and in-place quarantine on restore, **you should always maintain an independent backup of irreplaceable catalogs and RAW photos**—especially when testing a new release or workflow for the first time.
