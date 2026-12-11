@'
const config = {
  plugins: {
    "@tailwindcss/postcss": {},
  },
};

export default config;
'@ | Set-Content -Path "postcss.config.mjs" -Encoding UTF8

git add postcss.config.mjs
git commit -m "Add postcss.config.mjs at project root"
git push origin main