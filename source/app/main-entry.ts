import { startMainExplorer } from './main-explorer';

const app = await startMainExplorer(document.querySelector<HTMLElement>('#app')!);
window.addEventListener('pagehide', () => app.dispose(), { once: true });
