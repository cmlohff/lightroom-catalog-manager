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
          dark: "#1E2227",
          card: "#262B33",
          border: "#323842",
          light: "#F4F5F7",
          "card-light": "#FFFFFF",
          "border-light": "#E1E4E8",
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
