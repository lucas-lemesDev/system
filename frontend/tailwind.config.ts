import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          primary: '#884ca4',
          secondary: '#4b7166',
          accent: '#e2a9f1',
        },
      },
    },
  },
  plugins: [],
};

export default config;
