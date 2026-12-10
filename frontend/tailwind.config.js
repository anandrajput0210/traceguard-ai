/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
        serif: ['Georgia', 'Cambria', 'Times New Roman', 'Times', 'serif'],
        mono: ['JetBrains Mono', 'Fira Code', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        obsidian: {
          950: '#060913',
          900: '#0B0E14',
          850: '#0F172A',
          800: '#131722',
          700: '#23293A',
        },
        harbor: {
          cream: '#F7F5F0',
          border: '#E5DFD5',
          terracotta: '#B85D3B',
          terracottaHover: '#9E4C2E',
          ink: '#24201C',
          muted: '#6E665E',
        },
      },
    },
  },
  plugins: [],
};
