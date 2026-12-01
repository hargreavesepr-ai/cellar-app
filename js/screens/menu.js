// The small menu from the home page.

import { app } from '../app.js';
import { show, topBar } from '../ui.js';

export function menuScreen() {
  show(`
    ${topBar('Menu', '#/')}
    <div class="actions">
      <a class="btn btn-primary" href="#/elsewhere">Elsewhere – reserves &amp; en barrique</a>
      <a class="btn btn-secondary" href="#/history">History</a>
      ${app.adminPin ? '<a class="btn btn-secondary" href="#/add">Add a wine (admin)</a>' : ''}
      <a class="btn btn-secondary" href="#/settings">Settings</a>
    </div>
  `);
}
