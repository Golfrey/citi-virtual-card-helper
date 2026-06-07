/* @refresh reload */
import { render } from 'solid-js/web';

import cssText from './index.css?inline';
import App from './App';

const HOST_ID = 'citi-virtual-card-helper-root';

const existingHost = document.getElementById(HOST_ID);
existingHost?.remove();

const host = document.createElement('div');
host.id = HOST_ID;
document.documentElement.append(host);

const shadowRoot = host.attachShadow({ mode: 'open' });

const style = document.createElement('style');
style.textContent = cssText;
shadowRoot.append(style);

const appRoot = document.createElement('div');
shadowRoot.append(appRoot);

render(() => <App />, appRoot);
