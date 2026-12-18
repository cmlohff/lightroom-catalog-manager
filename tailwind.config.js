/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        surface: {
          dark: "rgb(var(--bg-canvas) / <alpha-value>)",
          canvas: "rgb(var(--bg-canvas) / <alpha-value>)",
          card: "rgb(var(--bg-surface) / <alpha-value>)",
          elevated: "rgb(var(--bg-elevated) / <alpha-value>)",
          border: "rgb(var(--border-subtle) / <alpha-value>)",
          light: "rgb(var(--bg-canvas) / <alpha-value>)",
          "card-light": "rgb(var(--bg-surface) / <alpha-value>)",
          "border-light": "rgb(var(--border-subtle) / <alpha-value>)",
        },
        ink: {
          primary: "rgb(var(--text-primary) / <alpha-value>)",
          secondary: "rgb(var(--text-secondary) / <alpha-value>)",
          muted: "rgb(var(--text-muted) / <alpha-value>)",
        },
        brand: {
          emerald: "#2ECC71",
          alert: "#E74C3C",
          blue: "#3498DB",
          amber: "#F39C12",
        },
      },
    },
  },
  plugins: [],
};
