@'
const config = {
  plugins: {
    "@tailwindcss/postcss": {},
  },
};

export default config;
'@ | Set-Content -Path .\postcss.config.mjs -Encoding UTF8