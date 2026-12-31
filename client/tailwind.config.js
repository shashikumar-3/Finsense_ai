/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        // Graphite semantic surface & text ramp (theme-aware via CSS variables)
        canvas: 'rgb(var(--canvas-rgb) / <alpha-value>)',
        sidebar: 'rgb(var(--sidebar-rgb) / <alpha-value>)',
        card: 'rgb(var(--card-rgb) / <alpha-value>)',
        raised: 'rgb(var(--raised-rgb) / <alpha-value>)',
        hairline: 'var(--hairline)',
        primary: 'rgb(var(--text-primary-rgb) / <alpha-value>)',
        secondary: 'rgb(var(--text-secondary-rgb) / <alpha-value>)',
        muted: 'rgb(var(--text-muted-rgb) / <alpha-value>)',
        accent: 'rgb(var(--accent-rgb) / <alpha-value>)',
        positive: 'rgb(var(--positive-rgb) / <alpha-value>)',
        negative: 'rgb(var(--negative-rgb) / <alpha-value>)',
        warning: 'rgb(var(--warning-rgb) / <alpha-value>)',

        // Legacy color aliases harmonized into the quiet graphite + emerald system
        ink: 'rgb(var(--canvas-rgb) / <alpha-value>)',
        panel: 'rgb(var(--sidebar-rgb) / <alpha-value>)',
        panelSoft: 'rgb(var(--card-rgb) / <alpha-value>)',
        line: 'var(--hairline)',
        aqua: 'rgb(var(--accent-rgb) / <alpha-value>)',
        sky: 'rgb(var(--accent-muted-rgb) / <alpha-value>)',
        violet: 'rgb(var(--text-secondary-rgb) / <alpha-value>)',
        cyan: 'rgb(var(--accent-rgb) / <alpha-value>)',
        gold: 'rgb(var(--warning-rgb) / <alpha-value>)',
        rose: 'rgb(var(--negative-rgb) / <alpha-value>)',
      },
      fontFamily: {
        display: ['"IBM Plex Sans"', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'sans-serif'],
        sans: ['"IBM Plex Sans"', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', 'monospace'],
      },
      borderRadius: {
        control: '8px',
        card: '12px',
        panel: '16px',
      },
      boxShadow: {
        glow: '0 8px 24px rgba(0, 0, 0, 0.28)',
        neon: 'inset 0 1px 0 rgba(255, 255, 255, 0.08)',
        insetSoft: 'inset 0 1px 0 rgba(255, 255, 255, 0.06)',
        surface: '0 1px 2px rgba(0, 0, 0, 0.08)',
        popover: '0 12px 32px rgba(0, 0, 0, 0.36)',
      },
      backgroundImage: {
        aurora: 'none',
        neon: 'none',
      },
      transitionTimingFunction: {
        calm: 'cubic-bezier(0.22, 1, 0.36, 1)',
      },
    },
  },
  plugins: [],
}
