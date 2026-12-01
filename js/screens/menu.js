// The small menu from the home page.

import { app } from '../app.js';
import { show, topBar } from '../ui.js';

export function menuScreen() {
  show(`
    ${topBar('Menu', '#/')}
    <div class="actions">
      <a class="btn btn-primary" href="#/summary">Summary – how many and where</a>
      <a class="btn btn-secondary" href="#/elsewhere">Elsewhere – reserves &amp; en barrique</a>
      <a class="btn btn-secondary" href="#/history">History</a>
      <a class="btn btn-secondary" href="#/year">What we drank this year</a>
      <a class="btn btn-secondary" href="#/ratings">Ratings</a>
      <a class="btn btn-secondary" href="#/print">Print the walls</a>
      ${app.adminPin ? '<a class="btn btn-secondary" href="#/add">Add a wine (admin)</a>' : ''}
      <a class="btn btn-secondary" href="#/settings">Settings</a>
    </div>
  `);
}
