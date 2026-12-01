// The small menu from the home page. Elsewhere and History arrive in Phase 4.

import { show, topBar } from '../ui.js';

export function menuScreen() {
  show(`
    ${topBar('Menu', '#/')}
    <div class="actions">
      <a class="btn btn-primary" href="#/settings">Settings</a>
    </div>
  `);
}
