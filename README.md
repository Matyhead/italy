# Bella Minuta

Lehká česká aplikace pro každodenní učení italštiny. Je navržená tak, aby stačilo pár minut denně: krátká lekce, kartičky, rychlý test a uložení pokroku v prohlížeči.

## Lokální spuštění

```bash
npm install
npm run dev
```

`npm run dev` spouští čistý Vite server. Ten neobsluhuje Vercel funkce, takže hlas v lokálu spadne na hlas zařízení.

Pro lokální test OpenAI hlasu použij:

```bash
npx vercel dev
```

K tomu musí být `OPENAI_API_KEY` nastavený i v lokálním prostředí, ne jen ve Vercelu.

## Build

```bash
npm run build
```

## Deploy na Vercel

Projekt je připravený jako Vite aplikace. Na Vercelu stačí importovat repozitář; `vercel.json` nastavuje:

- build command: `npm run build`
- output directory: `dist`
- framework: `vite`

## Kvalitní italský hlas

Aplikace má serverless endpoint `api/speak.js`, který používá OpenAI Text to Speech. Ve Vercelu nastav environment variable:

```bash
OPENAI_API_KEY=...
```

Když klíč není nastavený, aplikace automaticky spadne zpět na nejlepší italský hlas dostupný v zařízení. Ten ale nemusí znít dobře, proto je pro reálné učení lepší produkční AI hlas.

Obsah lekcí je v `src/data/lessons.ts`. Přidání další lekce znamená doplnit další objekt se slovíčky, větami a testem.
