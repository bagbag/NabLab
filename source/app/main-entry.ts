import { mountMainExplorer } from './main-explorer';

const app = mountMainExplorer(document.querySelector<HTMLElement>('#app')!);
window.addEventListener('pagehide', () => app.dispose(), { once: true });
