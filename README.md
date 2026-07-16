# Bella Minuta

Lehká česká aplikace pro každodenní učení italštiny. Je navržená tak, aby stačilo pár minut denně: krátká lekce, kartičky, rychlý test a uložení pokroku v prohlížeči.

## Lokální spuštění

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
```

## Deploy na Vercel

Projekt je připravený jako Vite aplikace. Na Vercelu stačí importovat repozitář; `vercel.json` nastavuje:

- build command: `npm run build`
- output directory: `dist`
- framework: `vite`

Obsah lekcí je v `src/data/lessons.ts`. Přidání další lekce znamená doplnit další objekt se slovíčky, větami a testem.
