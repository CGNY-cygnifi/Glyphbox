# Tonfall – webbapp

Statisk webbapp (PWA). Ingen server-kod och inget byggsteg: lägg hela mappen på
valfri webbserver med **https** så går den att öppna i webbläsaren och installera
på hemskärmen på iPhone.

## Lägga upp

Allt som krävs är https och att filerna ligger kvar i samma mappstruktur
(`sw.js`, `manifest.webmanifest` och `index.html` i samma mapp).

- **Egen domän / Proxmox** (t.ex. `tonfall.cygnifi.tech`, som appen redan länkar till):
  med Caddy räcker
  ```
  tonfall.cygnifi.tech {
      root * /srv/tonfall
      file_server
      header /sw.js Cache-Control "no-cache"
      header /index.html Cache-Control "no-cache"
  }
  ```
- **GitHub Pages / Netlify / Cloudflare Pages**: ladda upp mappens innehåll som det är.

Testa lokalt: `python3 -m http.server 8000` i mappen och öppna `http://localhost:8000`.

## Installera på iPhone

1. Öppna adressen i Safari.
2. Tryck på Dela-knappen → **Lägg till på hemskärmen**.
3. Tonfall öppnas sedan i helskärm som en egen app och fungerar utan nät
   (hela appen, låtar och kurs sparas i bakgrunden första gången den öppnas).

Appen visar själv en liten guide om detta första gången den öppnas i Safari.

## Uppdatera

Byt ut filerna. `sw.js` och `precache.json` har ett versionsnummer som bygget
räknar fram, så installerade appar hämtar den nya versionen nästa gång de
öppnas med nät.

## iPhone-specifikt

- Ljud spelas även när ringknappen står på ljudlöst.
- Innehållet håller sig fritt från notch, statusrad och rundade hörn, även
  liggande (pianot).
- Ljudet väcks igen när man går tillbaka till appen efter samtal eller hemskärm.
