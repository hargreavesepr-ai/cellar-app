// One bin on a phone: where it is, how full it is and what's in it.
// (On an iPad the same details show beside the map instead.)

import { app } from '../app.js';
import { binDetailsHtml, bindWineLinks } from './map.js';
import { esc, show, on, go } from '../ui.js';

export function binScreen(code) {
  show(`
    <header class="top-bar"><button class="btn btn-back js-back">‹ Back</button><h1>Bin ${esc(code)}</h1></header>
    ${binDetailsHtml(code)}
    <div class="actions">
      <button class="btn btn-secondary js-map">Back to the map</button>
    </div>
  `);
  bindWineLinks();
  on('.js-back', () => { if (history.length > 1) history.back(); else go('#/map'); });
  on('.js-map', () => { app.mapBin = code; app.mapView = ''; go('#/map'); });
}
