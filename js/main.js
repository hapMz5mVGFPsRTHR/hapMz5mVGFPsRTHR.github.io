import { createClient } from './github.js';
import { startApp } from './app.js';

const token = location.hash.slice(1).trim();
const root = document.getElementById('app');
if (token) startApp(createClient({ token }), root);
else root.textContent = 'Dieser Link ist unvollständig. Bitte den ganzen Link verwenden.';
addEventListener('hashchange', () => location.reload());
