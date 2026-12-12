import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        // Forensic Status Semantics (Light SaaS Palette)
        success: "#23866A",
        "success-container": "#E7F5EF",
        "on-success-container": "#18634E",
        warning: "#C58A32",
        "warning-container": "#FFF4DF",
        "on-warning-container": "#8A5B14",

        // Clean Light-Mode SaaS Surfaces, Typography & Teal/Blue Accents
        "light-primary": "#087F8C",
        "light-on-primary": "#FFFFFF",
        "light-primary-container": "#075E68",
        "light-on-primary-container": "#FFFFFF",
        "light-primary-soft": "#E3F3F2",

        "light-secondary": "#477BBA",
        "light-on-secondary": "#FFFFFF",
        "light-secondary-container": "#EAF1FA",
        "light-on-secondary-container": "#2F588C",

        "light-tertiary": "#C58A32",
        "light-on-tertiary": "#FFFFFF",
        "light-tertiary-container": "#FFF4DF",
        "light-on-tertiary-container": "#8A5B14",

        "light-error": "#C65353",
        "light-on-error": "#FFFFFF",
        "light-error-container": "#FCECEC",
        "light-on-error-container": "#963535",

        "light-background": "#F5F8FA",
        "light-on-background": "#172B3A",
        "light-surface": "#F5F8FA",
        "light-surface-dim": "#EDF3F5",
        "light-surface-bright": "#FFFFFF",
        "light-surface-container-lowest": "#FFFFFF",
        "light-surface-container-low": "#EDF3F5",
        "light-surface-container": "#E8EEF1",
        "light-surface-container-high": "#E1E9ED",
        "light-surface-container-highest": "#D4E0E6",
        "light-on-surface": "#172B3A",
        "light-surface-variant": "#EDF3F5",
        "light-on-surface-variant": "#526477",
        "light-on-surface-muted": "#8291A1",
        "light-on-surface-disabled": "#A8B3BE",
        "light-outline": "#CFD9DF",
        "light-outline-variant": "#E1E9ED",
        "light-divider": "#E8EEF1",
        "light-inverse-surface": "#172B3A",
        "light-inverse-on-surface": "#FFFFFF",
        "light-inverse-primary": "#087F8C",
      },
      borderRadius: {
        sm: "4px",
        DEFAULT: "6px",
        md: "8px",
        lg: "10px",
        full: "9999px",
      },
      spacing: {
        "gutter-xs": "4px",
        "gutter-sm": "8px",
        "gutter-md": "12px",
        "gutter-lg": "16px",
        "gutter-xl": "24px",
        section: "32px",
        "page-margin": "24px",
      },
      fontFamily: {
        display: ['"Space Grotesk"', "var(--font-space-grotesk)", "sans-serif"],
        headline: ['"Space Grotesk"', "var(--font-space-grotesk)", "sans-serif"],
        title: ['"Space Grotesk"', "var(--font-space-grotesk)", "sans-serif"],
        body: ["var(--font-geist-sans)", '"Geist"', "sans-serif"],
        label: ["var(--font-geist-sans)", '"Geist"', "sans-serif"],
        mono: ['"Geist Mono"', "var(--font-geist-mono)", "monospace"],
      },
      fontSize: {
        "display-lg": ["34px", { lineHeight: "40px", letterSpacing: "-0.5px", fontWeight: "700" }],
        "display-lg-mobile": [
          "26px",
          { lineHeight: "32px", letterSpacing: "-0.25px", fontWeight: "700" },
        ],
        "headline-lg": ["22px", { lineHeight: "28px", letterSpacing: "-0.25px", fontWeight: "600" }],
        "headline-md": ["18px", { lineHeight: "24px", letterSpacing: "-0.15px", fontWeight: "600" }],
        "title-md": ["15px", { lineHeight: "20px", letterSpacing: "0px", fontWeight: "600" }],
        "body-lg": ["15px", { lineHeight: "22px", letterSpacing: "0px", fontWeight: "400" }],
        "body-md": ["14px", { lineHeight: "20px", letterSpacing: "0px", fontWeight: "400" }],
        "body-sm": ["12px", { lineHeight: "17px", letterSpacing: "0.1px", fontWeight: "400" }],
        "label-lg": ["13px", { lineHeight: "18px", letterSpacing: "0.1px", fontWeight: "600" }],
        "label-sm": ["11px", { lineHeight: "14px", letterSpacing: "0.4px", fontWeight: "600" }],
        "mono-md": ["13px", { lineHeight: "18px", letterSpacing: "0px", fontWeight: "500" }],
        "mono-sm": ["11px", { lineHeight: "15px", letterSpacing: "0px", fontWeight: "500" }],
      },
      boxShadow: {
        "card-subtle": "0 1px 3px rgba(31, 55, 72, 0.06)",
        elevated: "0 8px 24px -4px rgba(31, 55, 72, 0.10), 0 1px 3px rgba(31, 55, 72, 0.06)",
      },
      transitionDuration: {
        "state-change": "140ms",
        "surface-enter": "220ms",
        "surface-exit": "150ms",
      },
      transitionDelay: {
        "state-change": "0ms",
        "surface-enter": "0ms",
        "surface-exit": "0ms",
      },
      transitionTimingFunction: {
        "state-change": "ease-out",
        "surface-enter": "cubic-bezier(0.2, 0, 0, 1)",
        "surface-exit": "cubic-bezier(0.3, 0, 1, 1)",
      },
    },
  },
  plugins: [],
};

export default config;
