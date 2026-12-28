# Money Tree

Where your money goes, a tree grows.

A personal expense tracker that runs as an installed web app. This repository holds only the screens. The payments live in a private Google Sheet, and the app fetches them with a private link that is typed in once and kept on the phone.

**Never put an app link, a key or real payments in this repository.** Anyone can read it.

| File | What it is |
| --- | --- |
| `index.html` | The whole app: look, screens and logic |
| `demo.js` | The test version's made-up payments |
| `sw.js` | Keeps the app on the phone so it opens with no signal |
| `manifest.webmanifest` | Name, colours and icon for the Home Screen |
| `icons/` | A temporary icon. Replace the files, keeping the same names and sizes |
| `fonts/` | Anek Latin, cut down to the characters the app uses, under the SIL Open Font License (`OFL.txt`) |

An update reaches the phone the second time the app is opened after it is published.
