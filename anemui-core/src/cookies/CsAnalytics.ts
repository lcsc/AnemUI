// Eventos de Matomo. Solo se envían si Matomo está cargado, es decir, si se han
// aceptado las cookies (loadCsicScript de CsCookies crea window._paq)
declare const window: Window & { _paq?: unknown[][] };

export function trackEvent(category: string, action: string, name?: string): void {
    if (!window._paq) return;
    window._paq.push(name === undefined
        ? ['trackEvent', category, action]
        : ['trackEvent', category, action, name]);
}

// Descargas: anemui-core y los visores descargan creando un <a download> y llamando
// a click(), casi siempre sin añadirlo a la página, así que el seguimiento de enlaces
// de Matomo no las ve. Se envuelve click() una vez para todos.
let downloadsHooked = false;
export function trackDownloads(): void {
    if (downloadsHooked) return;
    downloadsHooked = true;
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
        if (this.hasAttribute('download')) {
            const ext = (this.download.split('.').pop() || '').toLowerCase();
            trackEvent('Descarga', ext, this.download);
        }
        return click.call(this);
    };
}
