# App text in Chinese

- `zh-Hans.json`: Simplified Chinese. English text (as passed to `t()`, `tk()` or `tn()` in the code; `src/lib/i18n.test.ts` finds them all) mapped to Chinese. Edit this one.
- `zh-Hant.json`: Traditional Chinese with Taiwan wording, made from `zh-Hans.json`. Don't edit it by hand: run `node scripts/zh-hant.mjs` after changing `zh-Hans.json`, and add lasting wording fixes to that script.

`npm test` fails when the code has English text that `zh-Hans.json` doesn't translate, when a placeholder like `{n}` is missing, or when `zh-Hant.json` is out of date.
