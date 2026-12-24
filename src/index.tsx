/* @refresh reload */
import { render } from 'solid-js/web';

import cssText from './index.css?inline';
import App from './App';

const HOST_ID = 'citi-virtual-card-helper-root';

function supportsDashboard(path: string) {
  return path === '/US/ag/dashboard/summary' || path === '/US/ag/dashboard/summary/' ||
    path === '/US/nga/repcard' || path.startsWith('/US/nga/repcard/');
}

function mountDashboard() {
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.documentElement.append(host);

  const shadowRoot = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = cssText;
  const appRoot = document.createElement('div');
  shadowRoot.append(style, appRoot);

  const dispose = render(() => <App />, appRoot);
  return () => {
    dispose();
    host.remove();
  };
}

function watchDashboard() {
  let dispose: (() => void) | undefined;
  let timer: number | undefined;

  function unmount() {
    dispose?.();
    dispose = undefined;
  }

  function sync() {
    if (!supportsDashboard(location.pathname)) {
      unmount();
      return;
    }
    if (document.getElementById(HOST_ID)) return;
    unmount();
    dispose = mountDashboard();
  }

  // The Navigation API sees pushState and replaceState without patching Citi's router.
  const navigation = (window as Window & { navigation?: EventTarget }).navigation;
  function start() {
    navigation?.addEventListener('currententrychange', sync);
    window.addEventListener('popstate', sync);
    if (!navigation && timer === undefined) timer = window.setInterval(sync, 500);
    sync();
  }

  window.addEventListener('pagehide', () => {
    navigation?.removeEventListener('currententrychange', sync);
    window.removeEventListener('popstate', sync);
    window.clearInterval(timer);
    timer = undefined;
    unmount();
  });
  window.addEventListener('pageshow', start);
  start();
}

if (window.top === window.self && location.origin === 'https://online.citi.com') {
  watchDashboard();
}
