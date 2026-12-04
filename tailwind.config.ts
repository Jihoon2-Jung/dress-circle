import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: ['selector', '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        canvas: 'rgb(var(--bg-canvas-rgb) / <alpha-value>)',
        surface: 'rgb(var(--bg-surface-rgb) / <alpha-value>)',
        elevated: 'rgb(var(--bg-elevated-rgb) / <alpha-value>)',
        subtle: 'rgb(var(--border-subtle-rgb) / <alpha-value>)',
        primary: 'rgb(var(--text-primary-rgb) / <alpha-value>)',
        secondary: 'rgb(var(--text-secondary-rgb) / <alpha-value>)',
        muted: 'rgb(var(--text-muted-rgb) / <alpha-value>)',
        velvet: 'rgb(var(--brand-velvet-rgb) / <alpha-value>)',
        'velvet-hover': 'rgb(var(--brand-velvet-hover-rgb) / <alpha-value>)',
        spotlight: 'rgb(var(--brand-spotlight-rgb) / <alpha-value>)',
        status: {
          ok: 'rgb(var(--status-ok-rgb) / <alpha-value>)',
          warn: 'rgb(var(--status-warn-rgb) / <alpha-value>)',
          danger: 'rgb(var(--status-danger-rgb) / <alpha-value>)',
          neutral: 'rgb(var(--status-neutral-rgb) / <alpha-value>)',
        },
      },
      fontFamily: {
        sans: [
          'Pretendard',
          '-apple-system',
          'BlinkMacSystemFont',
          'system-ui',
          'Roboto',
          'Helvetica Neue',
          'Segoe UI',
          'Apple SD Gothic Neo',
          'Noto Sans KR',
          'Malgun Gothic',
          'sans-serif',
        ],
        serif: ['Georgia', 'Cambria', 'Times New Roman', 'serif'],
      },
      boxShadow: {
        card: '0 1px 3px rgba(16, 16, 19, 0.06), 0 1px 2px rgba(16, 16, 19, 0.03)',
        'card-hover': '0 10px 26px -8px rgba(107, 29, 47, 0.16)',
        sheet: '0 -8px 30px rgba(0, 0, 0, 0.22)',
      },
    },
  },
  plugins: [],
};

export default config;
