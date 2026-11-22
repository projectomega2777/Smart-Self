import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: 'class',
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        kirana: {
          50: '#f0fdf4',
          100: '#dcfce7',
          200: '#bbf7d0',
          300: '#86efac',
          400: '#4ade80',
          500: '#16a34a',
          600: '#15803d',
          700: '#166534',
          800: '#14532d',
          900: '#052e16',
        },
        saffron: {
          500: '#f97316',
          600: '#ea580c',
          700: '#c2410c',
        },
        whatsapp: {
          500: '#25D366',
          600: '#128C7E',
          700: '#075E54',
        }
      },
      minHeight: {
        touch: '48px',
      },
      minWidth: {
        touch: '48px',
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
        display: ['Inter', 'serif'],
      },
      // line heights used alongside font-size utilities
      lineHeight: {
        display: '1.15',
        pageTitle: '1.2',
        sectionTitle: '1.25',
        cardTitle: '1.3',
        body: '1.55',
        nav: '1.4',
        button: '1.4',
        label: '1.35',
        caption: '1.45',
        kpiValue: '1.15',
      },
    },
  },
  plugins: [],
};
export default config;
