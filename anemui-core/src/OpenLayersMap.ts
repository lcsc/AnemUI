import { Feature, Map, MapBrowserEvent, MapEvent, Overlay, TileQueue, View } from "ol";
import GeoJSON from 'ol/format/GeoJSON.js';
import { CsGeoJsonLayer, CsMap } from "./CsMap";
import { CsGeoJsonClick, CsLatLong, CsMapController, CsMapEvent } from "./CsMapTypes";
import { CsTimesJsData, CsViewerData, CsGeoJsonData, Array4Portion, ArrayData } from "./data/CsDataTypes";
import { MapOptions } from "ol/Map";
import { TileWMS, XYZ, OSM, TileDebug, ImageStatic as Static } from "ol/source";
import { Image as ImageLayer, Layer } from 'ol/layer';
import TileLayer from 'ol/layer/Tile';
import { Coordinate } from "ol/coordinate";
import { fromLonLat, transformExtent } from "ol/proj";
import { PaletteManager } from "./PaletteManager";
import { isTileDebugEnabled, isWmsEnabled, olProjection, initialZoom, computedDataTilesLayer, mapExtent, globalMap, exportCopyright, hasCanarias } from "./Env";
import proj4 from 'proj4';
import { register } from 'ol/proj/proj4.js';
import { buildImages, downloadXYChunk, CsvDownloadDone, downloadXYbyRegion, getPortionForPoint, downloadHistoricalDataForPercentile, calcPixelIndex, downloadTArrayChunked, downloadXYbyRegionMultiPortion } from "./data/ChunkDownloader";
import VectorSource from "ol/source/Vector";
import VectorLayer from "ol/layer/Vector";
import { Circle as CircleStyle, Fill, Stroke, Style } from 'ol/style.js';
import { FeatureLike } from "ol/Feature";
import { Select } from 'ol/interaction';
import { pointerMove } from 'ol/events/condition';
import { LayerManager } from "./LayerManager";
import { loadLatLogValue, loadGeoJsonData } from "./data/CsDataLoader";
import { trackEvent } from "./cookies/CsAnalytics";
import TileSource from "ol/source/Tile";
import { Geometry } from 'ol/geom';
import { EXPORT_HEADER_STYLE } from "./ui/Graph";
// import { renderers, defaultRenderer, getFolders } from "./tiles/Support";

// Define alternative projections
proj4.defs([
  ['EPSG:25830',
    '+proj=utm +zone=30 +ellps=GRS80 +units=m +no_defs'],
  ['EPSG:23030',
    '+proj=utm +zone=30 +ellps=intl +units=m +no_defs +type=crs'],
  ['recorte_aemet',
    '+proj=lcc +lat_1=40 +lat_0=40 +lon_0=-5 +k_0=1 +x_0=1424212.62930891 +y_0=1064393.31507647 +R=6367470 +units=m +no_defs +type=crs']
]);
register(proj4);

const imgStation = new CircleStyle({
  radius: 8,
  fill: new Fill({ color: '#00f855CC' }),
  stroke: new Stroke({ color: '#FFFFFF', width: 1 }),
});
export const DEF_STYLE_STATIONS = new Style({ image: imgStation, })

let contourStyle = new Style({
  fill: new Fill({ color: '#ffffff00' }),
  stroke: new Stroke({ color: '#b683a1', width: 2 }),
});

const contours = ["provincia", "autonomia"]

interface FeatureManagerOptions {
  folder: string;
  map: Map;
  csMap: OpenLayerMap;
  geoJSONData: CsGeoJsonData;
  maxFeatures?: number;
  loadThreshold?: number;
}

//const SLD='<?xml version="1.0" encoding="ISO-8859-1"?>'+
const SLD_HEADER = '<StyledLayerDescriptor version="1.0.0"' +
  ' xsi:schemaLocation="http://www.opengis.net/sld StyledLayerDescriptor.xsd"' +
  ' xmlns="http://www.opengis.net/sld"' +
  ' xmlns:ogc="http://www.opengis.net/ogc"' +
  ' xmlns:xlink="http://www.w3.org/1999/xlink"' +
  ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
  '<NamedLayer>' +
  '<Name>lcsc:value</Name>' +
  '<UserStyle>' +
  '<Title>NetCDF SPEI Custom</Title>' +
  '<FeatureTypeStyle>' +
  '<Rule>' +
  '<RasterSymbolizer>' +
  '<ColorMap>';
const SLD_END = '</ColorMap>' +
  '</RasterSymbolizer>' +
  '</Rule>' +
  '</FeatureTypeStyle>' +
  '</UserStyle>' +
  '  </NamedLayer>' +
  '</StyledLayerDescriptor>'


export class OpenLayerMap implements CsMapController {

  protected parent: CsMap;
  protected map: Map;
  protected marker: Overlay;
  protected mouseMoveTo: NodeJS.Timeout;
  // Distinguir clic simple de arrastre (ver trackPointerDrag()).
  private pointerDownXY: [number, number] | null = null;
  private pointerDragged: boolean = false;
  private static readonly DRAG_TOLERANCE_PX = 4;

  public value: Overlay;
  public popup: HTMLElement;
  public popupContent: HTMLDivElement;
  public defaultRenderer: string;
  public renderers: string[];

  protected dataWMSLayer: TileWMS;
  protected dataTilesLayer: (ImageLayer<Static> | TileLayer<TileSource>)[];

  // Definimos un diccionario vacío
  protected ncExtents: Array4Portion = {};
  protected lastSupport: string;

  protected terrainLayers: Layer[] = [];
  protected politicalLayer: Layer;
  private attributionEl: HTMLElement | null = null;
  protected uncertaintyLayer: (ImageLayer<Static> | TileLayer<TileSource>)[];
  private lastUncertaintyZoomLevel: number = 0; // zoom (redondeado) con el que se pintó la capa overlay
  private uncertaintyBuildId: number = 0; // identifica la última llamada a buildUncertaintyLayer
  private exportingMap: boolean = false; // true mientras exportMap() reencuadra y captura la vista
  private initialFitExtent: [number, number, number, number] | null = null;
  protected currentFeature: Feature;
  protected glmgr: GeoLayerManager;
  protected featureLayer: CsOpenLayerGeoJsonLayer;
  protected contourLayer: CsOpenLayerGeoJsonLayer;
  protected selectInteraction: Select;
  protected hoverInteraction: Select;
  protected selectableLayers: CsOpenLayerGeoJsonLayer[]

  protected setExtents(timesJs: CsTimesJsData, varId: string): void {
    timesJs.portions[varId].forEach((portion: string, index, array) => {
      let selector = varId + portion;
      let pxSize: number = (timesJs.lonMax[selector] - timesJs.lonMin[selector]) / (timesJs.lonNum[selector] - 1);

      const dataExtent = [
        timesJs.lonMin[selector] - pxSize / 2,
        timesJs.latMin[selector] - pxSize / 2,
        timesJs.lonMax[selector] + pxSize / 2,
        timesJs.latMax[selector] + pxSize / 2
      ];

      // Si el mapa está en una proyección diferente, transformar
      if (timesJs.projection !== olProjection) {
        const transformedExtent = transformExtent(
          dataExtent,
          timesJs.projection,
          olProjection
        );
        this.ncExtents[portion] = transformedExtent;
      } else {
        this.ncExtents[portion] = dataExtent;
      }
    });
  }

  /**
   * Calcula el extent combinado de todas las porciones para una variable dada.
   */
  protected computeCombinedExtent(timesJs: CsTimesJsData, varId: string): [number, number, number, number] | null {
    let combinedExtent: [number, number, number, number] | null = null;
    timesJs.portions[varId].forEach((portion: string) => {
      const extent = this.ncExtents[portion];
      if (extent) {
        if (!combinedExtent) {
          combinedExtent = [...extent] as [number, number, number, number];
        } else {
          combinedExtent[0] = Math.min(combinedExtent[0], extent[0]);
          combinedExtent[1] = Math.min(combinedExtent[1], extent[1]);
          combinedExtent[2] = Math.max(combinedExtent[2], extent[2]);
          combinedExtent[3] = Math.max(combinedExtent[3], extent[3]);
        }
      }
    });
    return combinedExtent;
  }

  init(_parent: CsMap): void {
    this.parent = _parent;
    const state = this.parent.getParent().getState();
    const timesJs = this.parent.getParent().getTimesJs();
    const center: Coordinate = fromLonLat([timesJs.center['lng'], timesJs.center['lat']], olProjection);
    this.setExtents(timesJs, state.varId);
    this.defaultRenderer = this.parent.getParent().getDefaultRenderer()
    this.renderers = this.parent.getParent().getRenderers()
    let layers: (ImageLayer<Static> | TileLayer<TileSource>)[] = isWmsEnabled ? this.buildWmsLayers(state) : this.buildChunkLayers(state);

    // Visor global (gams y similares, ver globalMap en Env.ts): igual que
    // mapExtent limita la vista al rectángulo Península+Baleares+Canarias en
    // los visores de España (más abajo), aquí se limita al mundo entero —
    // sin esto se puede desplazar horizontalmente sin límite (países
    // repetidos al enrollar la vista) o verticalmente más allá de los polos
    // (huecos en blanco, sin datos). View.extent (constrainOnlyCenter=false
    // por defecto) ya impide por sí solo que se vea nada fuera del extent,
    // tanto al desplazar como al alejar el zoom — no hace falta el ajuste
    // manual de minZoom que sí necesita el caso mapExtent (ahí se calcula a
    // partir de un fit con padding, no de un rectángulo fijo conocido).
    // ±85.0511° es el límite real de Web Mercator (EPSG:3857): más allá la
    // proyección diverge a infinito. gams usa EPSG:4326, sin esa limitación,
    // así que ahí se usan los polos reales (±90°).
    const worldExtent4326: [number, number, number, number] = [-180, -90, 180, 90];
    const worldExtent = olProjection === 'EPSG:4326'
      ? worldExtent4326
      : transformExtent([-180, -85.0511, 180, 85.0511], 'EPSG:4326', olProjection) as [number, number, number, number];

    // El extent bloquea que se pueda desplazar/alejar más allá del mundo,
    // pero no obliga a que el rectángulo del mundo llene exactamente el
    // contenedor #map (initialZoom es un valor fijo, no calculado por fit)
    // — si la proporción ancho/alto del contenedor no coincide con la del
    // mundo (2:1), queda un hueco en blanco por encima/debajo. Se disimula
    // con una clase en <body> (ver body.global-map en anemui-core.scss)
    // que le pone de fondo el mismo azul del océano de OpenStreetMap, en
    // vez de blanco — exclusivo de visores globalMap.
    if (globalMap) {
      document.body.classList.add('global-map');
    }

    let options: MapOptions = {
      target: 'map',
      layers: layers,
      controls: [],
      view: new View({
        center: center,
        zoom: initialZoom,
        projection: olProjection,
        ...(globalMap ? { extent: worldExtent } : {})
      })
    };

    this.map = new Map(options);

    this.createAttributionEl();

    if (mapExtent) {
      const viewExtent = olProjection === 'EPSG:4326'
        ? mapExtent
        : transformExtent(mapExtent, 'EPSG:4326', olProjection) as [number, number, number, number];
      this.initialFitExtent = viewExtent;
      const doFit = () => {
        this.map.updateSize();
        const sz = this.map.getSize();
        const view = this.map.getView();
        view.fit(viewExtent, { padding: [10, 10, 10, 10], duration: 0 });
        // Lock pan/zoom limits to the initial viewport bounds
        const fittedZoom = view.getZoom()!;
        const fittedCenter = view.getCenter()!;
        const fittedViewportExtent = view.calculateExtent(sz);
        // Ampliar el extent vertical para que se pueda centrar en Canarias (sur)
        // y en el norte de España (norte), manteniendo los límites horizontales.
        // Visores sin datos en Canarias (hasCanarias=false en Env.ts, ver env.js
        // del visor): basta un margen simétrico pequeño al sur, igual que al norte.
        const vph = (fittedViewportExtent[3] - fittedViewportExtent[1]) / 2;
        const southPad = hasCanarias ? vph * 0.5 : vph * 0.1;
        const panExtent: [number, number, number, number] = [
          fittedViewportExtent[0],
          fittedViewportExtent[1] - southPad, // sur: +media altura para llegar a Canarias
          fittedViewportExtent[2],
          fittedViewportExtent[3] + vph * 0.5, // norte: margen pequeño (Santander ya está cerca del borde)
        ];
        this.map.setView(new View({
          center: fittedCenter,
          zoom: fittedZoom,
          minZoom: fittedZoom,
          projection: olProjection,
          extent: panExtent
        }));
      };
      const size = this.map.getSize();
      if (size && size[0] > 0 && size[1] > 0) {
        doFit();
      } else {
        this.map.once('rendercomplete', doFit);
      }
    } else {
      this.initialFitExtent = this.computeCombinedExtent(timesJs, state.varId);
    }
    let self = this;
    this.map.on('movestart', event => { self.onDragStart(event) })
    this.map.on('loadend', () => { self.onMapLoaded() })
    this.trackPointerDrag();
    this.map.on('click', (event) => { if (!self.pointerDragged) self.onClick(event) })
    this.map.on('moveend', self.handleMapMove.bind(this));
    this.marker = new Overlay({
      positioning: 'center-center',
      element: document.createElement('div'),
      stopEvent: false,
    })
    // El popup (#popUp) se mantiene en document.body para que su z-index opere en el
    // stacking context raíz y no quede tapado por la barra de menú (#map z-index:0).
    this.popup = document.getElementById('popUp') as HTMLElement;
    if (this.popup && this.popup.parentElement !== document.body) {
      document.body.appendChild(this.popup);
    }
    // this.value se usa solo para poder llamar removeOverlay en el cleanup; el posicionado
    // real se hace manualmente en showValue() con coordenadas de pantalla (position: fixed).
    this.value = new Overlay({
      positioning: 'top-left',
      element: document.createElement('div'),
      stopEvent: false,
    });
    this.map.addOverlay(this.marker);
    this.map.addOverlay(this.value);
    this.marker.getElement().classList.add("marker")
    this.buildPopUp()
    this.map.on('pointermove', (event) => self.onMouseMove(event))
    // Ocultar el popup cuando el cursor sale del canvas del mapa (incluyendo widgets superpuestos).
    // Se usa mousemove global porque el widget del selector puede solapar visualmente el viewport
    // y el evento mouseleave del viewport no llega en ese caso.
    // Además se cancela el debounce de onMouseMove para que no reaparezca tras el hide.
    document.addEventListener('mousemove', (e: MouseEvent) => {
      const viewport = self.map.getViewport();
      if (!viewport.contains(e.target as Node)) {
        if (self.mouseMoveTo) { clearTimeout(self.mouseMoveTo); self.mouseMoveTo = undefined; }
        self.popup.hidden = true;
        self.hideMarker();
      }
    })
    this.lastSupport = this.parent.getParent().getDefaultRenderer()
    this.buildFeatureLayers();
    if (!isWmsEnabled) {
      this.buildDataTilesLayers(state, timesJs);
    }
  }

  private buildWmsLayers(state: CsViewerData): (ImageLayer<Static> | TileLayer<TileSource>)[] {
    this.dataWMSLayer = new TileWMS({
      url: '/geoserver/lcsc/wms',
      params: { 'LAYERS': 'lcsc:value', 'FORMAT': 'image/png', 'TRANSPARENT': true, "TILED": true, time: state.times[state.selectedTimeIndex] },
      serverType: 'geoserver',
      // Countries have transparency, so do not fade tiles:
      transition: 0,
    });
    this.dataWMSLayer.updateParams({ STYLES: undefined, SLD_BODY: this.getSld() });
    this.dataTilesLayer = [];
    this.uncertaintyLayer = [];
    let tileLayer = new TileLayer({
      source: this.dataWMSLayer
    });
    return [
      new TileLayer({
        source: new XYZ({
          url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
        })
      }),
      tileLayer,
      new TileLayer({
        source: new XYZ({
          url: 'https://stamen-tiles-{a-d}.a.ssl.fastly.net/toner-hybrid/{z}/{x}/{y}.png'
        })
      })
    ];
  }

  public getParent(): CsMap {
    return this.parent;
  }

  private buildChunkLayers(state: CsViewerData): (ImageLayer<Static> | TileLayer<TileSource>)[] {
    let lmgr = LayerManager.getInstance();
    let layers: (ImageLayer<Static> | TileLayer<TileSource>)[] = [];

    let layersLength = lmgr.getBaseSelected().length - 1;

    this.terrainLayers = [];
    // Siempre dos capas de terreno (global debajo, nacional encima): si se arranca con
    // una sola, la segunda queda oculta hasta que se elija una nacional.
    for (let i = 0; i < 2; i++) {
      const inUse = i <= layersLength;
      let terrain = new TileLayer({
        source: inUse ? lmgr.getBaseLayerSource(i) as TileSource : undefined,
        visible: inUse
      });
      this.terrainLayers.push(terrain);
      layers.push(terrain);
    }

    let political = lmgr.getTopLayerOlLayer() as TileLayer<TileSource>;
    political.setZIndex(5000);
    this.politicalLayer = political

    this.dataTilesLayer = [];
    this.uncertaintyLayer = lmgr.getUncertaintyLayer();

    layers.push(political);
    const nomLayers = lmgr.getNomenclatorLayers();
    nomLayers.forEach(l => layers.push(l as any));

    if (isTileDebugEnabled)
      layers.push(new TileLayer({
        source: new TileDebug(),
        zIndex: 10000
      }));

    return layers;
  }

  private buildPopUp(): void {
    this.popup.setAttribute("role", "popup")
    this.popupContent = document.createElement("div");
    this.popupContent.setAttribute("role", "popup-content")
    this.popup.appendChild(this.popupContent);
    this.popup.hidden = true;
  }

  public onMouseMove(event: MapBrowserEvent<any>) {
    this.hideMarker();
    if (this.mouseMoveTo) { clearTimeout(this.mouseMoveTo) }
    this.mouseMoveTo = setTimeout(() => {
      let mapEvent: CsMapEvent = this.toCsMapEvent(event)
      this.parent.getParent().getRightBar().enableLatLng(mapEvent.latLong)
      // this.onMouseMoveEnd(this.toCsMapEvent(event));
      this.onMouseMoveEnd(mapEvent);
    }, 100)
  }

  private toCsMapEvent(event: MapEvent): CsMapEvent {
    let ret = new CsMapEvent();
    ret.original = event;

    let coord = event.frameState.viewState.center
    if (event.type == 'click' || event.type == 'pointermove') {
      let browserEvent = event as MapBrowserEvent<any>
      coord = browserEvent.coordinate
    }

    ret.point = { x: coord[0], y: coord[1] }
    const coord4326: number[] = proj4(olProjection, 'EPSG:4326', coord);
    ret.latLong = { lat: coord4326[1], lng: coord4326[0] }
    return ret;
  }

  public onMouseMoveEnd(event: CsMapEvent): void {
    let self = this;
    const state = this.parent.getParent().getState();
    const timesJs = this.parent.getParent().getTimesJs();

    // ELIMINAR toda la lógica de shouldShowPercentileClock de aquí
    // Solo mantener el flujo normal de hover
    // El valor de píxel solo se usa en Rejilla. Con soporte de features (Provincia,
    // CCAA...) el dato sale de featureLayer.indexData: pedirlo igualmente obligaba a
    // esperar a extractValueChunkedFromXY, que descarga el chunk de state.varId si
    // computedLayer es false (p.ej. retorno-lluvias arrancando en Provincia).
    const pixelValue: Promise<number[]> = state.support == this.defaultRenderer
      ? loadLatLogValue(event.latLong, state, timesJs, this.getZoom())
      : Promise.resolve([]);
    Promise.all([pixelValue, this.loadOverlayValue(event.latLong, state, timesJs)])
      .then(([value, overlayValue]) => {
        state.overlayValue = overlayValue;
        if (state.support == this.defaultRenderer) {
          // value[2] codifica Canarias/Península (0/1), un esquema propio de
          // los visores de España con dos portions. Los visores "globalMap"
          // (p.ej. gams) tienen una única portion sin sufijo (''); forzarla
          // aquí evita que el popup busque luego en un portion '_pen'/'_can'
          // que no existe para ellos (ver App.ts formatPopupValue).
          self.showValue(event.latLong, value[0], value[1], globalMap ? '' : (value[2] == 0? '_can':'_pen'));
        } else {
          let evt = event.original
          var features: Feature[] = [];
          this.map.forEachFeatureAtPixel(evt.pixel, (feature: Feature) => {
            features.push(feature);
          });

          let selectableFeatureIDS: string[] = []

          if (features.length > 0) {
            const selectableFeatures = self.featureLayer.getFeatures();
            selectableFeatures.forEach(feature => {
              selectableFeatureIDS.push(feature.properties['id'])
            })
            for (var i = 0; i < features.length; ++i) {
              if (selectableFeatureIDS.includes(features[i].getProperties()['id']))
                self.featureLayer.showFeatureValue(self.featureLayer.indexData, features[i], event.original.pixel, event.latLong)
            }
          }
        }
      })
      .catch(reason => {
        console.log("error: " + reason)
      })
  }

  public onDragStart(event: MapEvent) {
    let tileQueue = event.frameState["tileQueue"] as TileQueue
    if (tileQueue.getCount() == 0) {
      this.parent.onDragStart(this.toCsMapEvent(event))
    }
  }

  // Clic y arrastre (desplazar el mapa) no debe abrir el gráfico del píxel.
  // En principio OpenLayers ya omite 'click' tras un 'pointerdrag', pero en
  // los visores AEMET/LCSC el arrastre estaba abriendo igualmente el gráfico.
  // Se mide el desplazamiento real del puntero con eventos nativos (fase de
  // captura), independientemente de lo que haga la vista.
  private trackPointerDrag(): void {
    const viewport = this.map.getViewport();
    viewport.addEventListener('pointerdown', (e: PointerEvent) => {
      this.pointerDownXY = [e.clientX, e.clientY];
      this.pointerDragged = false;
    }, true);
    document.addEventListener('pointermove', (e: PointerEvent) => {
      if (!this.pointerDownXY || this.pointerDragged) return;
      const dx = e.clientX - this.pointerDownXY[0];
      const dy = e.clientY - this.pointerDownXY[1];
      if (Math.hypot(dx, dy) > OpenLayerMap.DRAG_TOLERANCE_PX) this.pointerDragged = true;
    }, true);
    // pointerDragged se mantiene hasta el siguiente pointerdown: el 'click'
    // de OpenLayers se emite dentro del mismo pointerup, así que limpiarlo
    // aquí lo borraría antes de que onClick llegue a consultarlo.
    document.addEventListener('pointerup', () => { this.pointerDownXY = null; }, true);
  }

  public isPointerDragged(): boolean {
    return this.pointerDragged;
  }

  public onMapLoaded() {
    this.parent.onMapLoaded();
  }

  public onClick(event: MapEvent) {
    const state = this.parent.getParent().getState();

    if (!Number.isNaN(state.xyValue)) {
      this.parent.onMapClick(this.toCsMapEvent(event));
      return;
    }

    // En touch/móvil no hay pointermove antes del tap, así que xyValue nunca
    // se ha calculado por el hover. Calculamos el valor del punto pulsado
    // directamente, igual que hace onMouseMoveEnd, antes de decidir si se abre el gráfico.
    if (state.support !== this.defaultRenderer) return;

    const self = this;
    const mapEvent = this.toCsMapEvent(event);
    const timesJs = this.parent.getParent().getTimesJs();

    Promise.all([loadLatLogValue(mapEvent.latLong, state, timesJs, this.getZoom()), this.loadOverlayValue(mapEvent.latLong, state, timesJs)])
      .then(([value, overlayValue]) => {
        state.overlayValue = overlayValue;
        self.showValue(mapEvent.latLong, value[0], value[1], globalMap ? '' : (value[2] == 0 ? '_can' : '_pen'));
        if (!Number.isNaN(state.xyValue)) {
          self.parent.onMapClick(mapEvent);
        }
      })
      .catch(reason => {
        console.log("error: " + reason);
      });
  }

  public handleMapMove() {
    let state = this.parent.getParent().getState();
    // Mover el mapa no recarga los datos: la capa de features ya tiene todas
    // (sin filtro por vista desde el 13/10/2026). Solo se recarga si el zoom
    // cambia de nivel en un soporte con varias capas (Unidad administrativa:
    // autonomía, provincia o municipio, ver selectDataFolder).
    if (state.support != this.defaultRenderer) {
      const folders = this.parent.getParent().getFolders(state.support);
      if (folders && folders.length > 1
          && this.glmgr.getGeoLayer(this.selectDataFolder(folders)) !== this.featureLayer) {
        this.parent.getParent().update();
      }
    }

    // Reconstruir capa de incertidumbre si el zoom cruza un umbral de densidad,
    // salvo que el painter activo indique que no necesita reconstruirse (skipZoomRebuild).
    // Durante exportMap() la vista se reencuadra temporalmente (Península,
    // Canarias) y se restaura después: no reconstruir aquí, porque la
    // reconstrucción es asíncrona y dejaría la capa vacía justo al capturarla.
    if (!this.exportingMap && state.uncertaintyLayer && this.uncertaintyLayer && this.uncertaintyLayer.length > 0) {
      const overlayKey = state.overlayVarId?.includes('_pvalue') ? 'significance' : 'uncertainty';
      const activePainter = PaletteManager.getInstance().getNamedPainter(overlayKey);
      if (!(activePainter as any)?.skipZoomRebuild) {
        // El tamaño de las X depende del zoom con el que se pinta la capa: repintar en cuanto
        // cambie de nivel entero para que no se muestren muy encogidas (moiré) o estiradas
        const currentLevel = Math.round(this.getZoom());
        if (currentLevel !== this.lastUncertaintyZoomLevel) {
          this.lastUncertaintyZoomLevel = currentLevel;
          setTimeout(() => {
            let timesJs = this.parent.getParent().getTimesJs();
            this.buildUncertaintyLayer(state, timesJs);
          }, 0);
        }
      }
    }
  }

  public putMarker(pos: CsLatLong): void {
    this.marker.setPosition(proj4('EPSG:4326', olProjection, [pos.lng, pos.lat]))
  }

  public hideMarker(): void {
    this.marker.setPosition(undefined)
  }

  public computeLayerData(t: number, varName: string, portion: string): Promise<number[]> {
    let promise: Promise<number[]> = this.parent.getParent().computeLayerData(t, varName, portion);
    return promise;
  }

  public computeFeatureLayerData(time: string, folder: string, varName: string, doneCb: CsvDownloadDone) {
    this.parent.getParent().computeFeatureLayerData(time, folder, varName, doneCb);
  }

  private getSld(): string {
    let ret = SLD_HEADER;
    let values = this.parent.getParent().getLegendValues();
    let mgr = PaletteManager.getInstance().getPainter();
    let min = this.parent.getParent().getTimesJs().varMin[this.parent.getParent().getState().varId][this.parent.getParent().getState().selectedTimeIndex];
    let max = this.parent.getParent().getTimesJs().varMax[this.parent.getParent().getState().varId][this.parent.getParent().getState().selectedTimeIndex];
    let limit = this.parent.getParent().getState().selectionParam;
    values = values.sort((a, b) => a - b);
    values.map((val, index) => {
      let alpha = 0
      if (val > limit)
        alpha = 1;
      ret += '<ColorMapEntry color="' + mgr.getColorString(val, min, max) + '" quantity="' + val + '" label="' + val + '" opacity="' + alpha + '"/>'
    });

    ret += SLD_END;
    return ret;
  }

  public getZoom(): number {
    return this.map.getView().getZoom();
  }
  /**
   * Valor de la capa overlay (incertidumbre/significación) en el punto, para que el popup
   * solo muestre su mensaje sobre los píxeles marcados. NaN si la capa no está activa o no hay dato.
   */
  private loadOverlayValue(latLong: CsLatLong, state: CsViewerData, timesJs: CsTimesJsData): Promise<number> {
    // Misma variable que usa buildUncertaintyLayer() para pintar las X
    const overlayVarId = state.overlayVarId || (state.varId + '_uncertainty');
    if (!state.uncertaintyLayer || !timesJs.portions[overlayVarId]) return Promise.resolve(NaN);
    const overlayState: CsViewerData = { ...state, varId: overlayVarId, computedLayer: false };
    return loadLatLogValue(latLong, overlayState, timesJs, this.getZoom())
      .then(v => v[1])
      .catch(() => NaN);
  }

  public showValue(pos: CsLatLong, pixelIndex: number, value: number, portion: string, int: boolean = false): void {
    value = this.parent.getParent().filterPointValue(pos, value);
    if (Number.isNaN(value)) {
      this.parent.getParent().getState().xyValue = NaN;
      this.popup.hidden = true;
      return;
    }
    this.parent.getParent().getState().xyValue = value;
    this.popupContent.innerHTML = this.formatPopupValue(pos, pixelIndex, portion, value, int);

    // Posicionar el popup con coordenadas de pantalla (position:fixed) para que su
    // z-index opere en el stacking context raíz y supere al menú.
    const coord = proj4('EPSG:4326', olProjection, [pos.lng, pos.lat]);
    const pixel = this.map.getPixelFromCoordinate(coord);
    if (pixel) {
      const rect = this.map.getViewport().getBoundingClientRect();
      this.popup.style.left = (rect.left + pixel[0]) + 'px';
      this.popup.style.top  = (rect.top  + pixel[1]) + 'px';
    }

    this.popupContent.style.visibility = 'visible';
    this.popup.hidden = false;
  }

  public formatPopupValue(pos: CsLatLong, pixelIndex: number, portion: string,  value: number, int: boolean = false): string {
    value = int ? Math.round(value) : value
    return this.parent.getParent().formatPopupValue(' [' + pos.lat.toFixed(2) + ', ' + pos.lng.toFixed(2) + ']: ', pixelIndex, portion, value);
  }

  public onFeatureClick(feature: GeoJSON.Feature, folder:string, event: any) {
    let state = this.parent.getParent().getState()
    if(typeof state.times === 'string' && !computedDataTilesLayer) return 1
    if (feature) {
      let stParams = { 'id': feature.properties['id'], 'name': feature.properties['name'], 'folder': folder };
      trackEvent('Gráfico', state.support == this.renderers[0] ? 'Estación' : 'Región', state.varId);
      if (state.support== this.renderers[0])  this.parent.getParent().showGraph({ type: 'station', stParams })
      this.parent.getParent().showGraph({ type: 'region', stParams })
    }
  }

  public refreshFeatureLayer() {
    if (this.featureLayer && this.featureLayer.refresh) {
      this.featureLayer.refresh();
    }
  }


  public async buildDataTilesLayers(state: CsViewerData, timesJs: CsTimesJsData): Promise<void> {
    let app = window.CsViewerApp;

    // Guardar referencia a las capas antiguas (se eliminan después del fade-in de las nuevas)
    const oldDataLayers = this.dataTilesLayer ? [...this.dataTilesLayer] : [];
    const oldUncertaintyLayers = this.uncertaintyLayer ? [...this.uncertaintyLayer] : [];

    this.dataTilesLayer = [];
    this.uncertaintyLayer = [];

    if (!timesJs.portions[state.varId]) {
      console.warn('No portions found for varId:', state.varId);
      // Limpiar capas antiguas si no hay datos
      this.dataTilesLayer = oldDataLayers;
      this.safelyRemoveDataLayers();
      if (oldUncertaintyLayers.length > 0) {
        this.uncertaintyLayer = oldUncertaintyLayers;
        this.safelyRemoveUncertaintyLayers();
      }
      return;
    }

    timesJs.portions[state.varId].forEach((portion: string, index, array) => {
      let imageLayer: ImageLayer<Static> = new ImageLayer({
        visible: true,
        opacity: (100 - PaletteManager.getInstance().getTransparency()) / 100,
        zIndex: 100,
        source: null
      });

      this.dataTilesLayer.push(imageLayer);

      imageLayer.on('change:opacity', () => {
    const newOpacity = imageLayer.getOpacity();
    if (this.featureLayer?.geoLayer) {
        this.featureLayer.geoLayer.setOpacity(newOpacity);
    }
});

      // Insertar la capa antes de la capa política (no al final)
      const layers = this.map.getLayers();
      const politicalIndex = layers.getArray().indexOf(this.politicalLayer);
      if (politicalIndex !== -1) {
        layers.insertAt(politicalIndex, imageLayer);
      } else {
        layers.push(imageLayer);
      }

    });

    let promises: Promise<number[]>[] = [];
    this.setExtents(timesJs, state.varId);

    if (computedDataTilesLayer) {
      timesJs.portions[state.varId].forEach((portion: string) => {
        promises.push(this.computeLayerData(state.selectedTimeIndex, state.varId, portion));
      });
    } else {
      timesJs.portions[state.varId].forEach((portion: string, index, array) => {
        promises.push(downloadXYChunk(state.selectedTimeIndex, state.varId, portion, timesJs));
      });
    }

    if (this.dataTilesLayer.length > 0 && promises.length > 0) {
      // PRIMERO construir la capa de datos principal (esto guarda mainLayerData)
      await buildImages(promises, this.dataTilesLayer, state, timesJs, app, this.ncExtents, false);

      // Eliminar capas antiguas AHORA que las nuevas están listas
      oldDataLayers.forEach((layer) => {
        if (layer && this.map) {
          try {
            layer.setVisible(false);
            if (layer.setSource) layer.setSource(null);
            const layers = this.map.getLayers();
            if (layers && layers.getArray().includes(layer)) {
              layers.remove(layer);
            }
            if (typeof layer.dispose === 'function') layer.dispose();
          } catch (e) { /* ignore */ }
        }
      });
      if (oldUncertaintyLayers.length > 0) {
        oldUncertaintyLayers.forEach((layer) => {
          if (layer && this.map) {
            try {
              layer.setVisible(false);
              const layers = this.map.getLayers();
              if (layers && layers.getArray().includes(layer)) {
                layers.remove(layer);
              }
              if (typeof layer.dispose === 'function') layer.dispose();
            } catch (e) { /* ignore */ }
          }
        });
      }

      // Mostrar las capas de datos directamente
      this.dataTilesLayer.forEach((layer) => {
        layer.setVisible(true);
        layer.changed();
      });

      // Renderizar el mapa
      this.map.render();
      this.map.renderSync();

      // DESPUÉS construir la capa de incertidumbre (usa mainLayerData como máscara)
      if (state.uncertaintyLayer) {
        await this.buildUncertaintyLayer(state, timesJs);
      }

      // Ajustar la vista inicial para mostrar todo el territorio (Península + Canarias).
      // Se aplica aquí, una vez que todos los renders han terminado, para evitar snap-back.
      if (this.initialFitExtent) {
        this.map.updateSize();
        this.map.getView().fit(this.initialFitExtent, {
          padding: [10, 10, 10, 10],
          duration: 0
        });
        this.initialFitExtent = null;
      }
    }
  }

  public setDataLayerOpacity(opacity: number): void {
    if (this.dataTilesLayer) {
        this.dataTilesLayer.forEach(layer => {
            if (layer) layer.setOpacity(opacity);
        });
    }
    if (this.featureLayer?.geoLayer) {
        this.featureLayer.geoLayer.setOpacity(opacity);
    }
}

  // Safe layer removal method
  private safelyRemoveDataLayers(): void {
    if (this.dataTilesLayer && Array.isArray(this.dataTilesLayer)) {
      this.dataTilesLayer.forEach((layer: ImageLayer<Static> | TileLayer<TileSource>) => {
        if (layer && this.map) {
          try {
            // Set layer invisible and source to null before removing
            layer.setVisible(false);
            if (layer.setSource) {
              layer.setSource(null);
            }

            // Check if layer exists in map before removing
            const layers = this.map.getLayers();
            if (layers && layers.getArray().includes(layer)) {
              layers.remove(layer);
            }

            // Dispose of layer resources if method exists
            if (typeof layer.dispose === 'function') {
              layer.dispose();
            }
          } catch (error) {
            console.warn('Error removing layer:', error);
          }
        }
      });

      // Clear the array
      this.dataTilesLayer = [];
    }
    this.dataTilesLayer = [];
  }

  // Fix for uncertainty layer with proper initialization
  public async buildUncertaintyLayer(state: CsViewerData, timesJs: CsTimesJsData): Promise<void> {
    let lmgr = LayerManager.getInstance();
    let app = window.CsViewerApp;
    const buildId = ++this.uncertaintyBuildId;
    this.lastUncertaintyZoomLevel = Math.round(this.getZoom());

    // Safely remove existing uncertainty layers
    this.safelyRemoveUncertaintyLayers();

    // Siempre empezar con un array limpio, propio de esta llamada
    const builtLayers: ImageLayer<Static>[] = [];
    this.uncertaintyLayer = builtLayers;

    const uncertaintyVarId = state.overlayVarId || (state.varId + '_uncertainty');
    if (!timesJs.portions[uncertaintyVarId]) {
      console.warn('No overlay portions found for varId:', uncertaintyVarId);
      return;
    }

    timesJs.portions[uncertaintyVarId].forEach((portion: string, index, array) => {
      let imageLayer: ImageLayer<Static> = new ImageLayer({
        visible: false,
        opacity: 1.0,
        zIndex: 2000, // Entre capas de datos (100) y capa política (5000)
        source: null,
        className: 'uncertainty-layer' // Agregar clase CSS para la capa de incertidumbre
      });

      if (imageLayer) {
        this.uncertaintyLayer.push(imageLayer);
        // Insertar antes de la capa política
        const layers = this.map.getLayers();
        const politicalIndex = layers.getArray().indexOf(this.politicalLayer);
        if (politicalIndex !== -1) {
          layers.insertAt(politicalIndex, imageLayer);
        } else {
          const insertIndex = Math.max(0, layers.getLength() - 1);
          layers.insertAt(insertIndex, imageLayer);
        }
      }
    });

    let promises: Promise<number[]>[] = [];
    // No llamar setExtents para uncertaintyVarId: usa el extent del dato (ya calculado con
    // pxSize del dato). El extent de incertidumbre difiere en pxSize cuando la resolución
    // de incertidumbre es mayor que la del dato (p.ej. 1090 vs 545 en CCM), lo que causaría
    // un desplazamiento de escala al renderizar en OL.

    timesJs.portions[uncertaintyVarId].forEach((portion: string, index, array) => {
      promises.push(downloadXYChunk(state.selectedTimeIndex, uncertaintyVarId, portion, timesJs));
    });

    if (this.uncertaintyLayer.length > 0 && promises.length > 0) {
      // Esperar a que se construyan las imágenes antes de registrar las capas
      await buildImages(promises, builtLayers, state, timesJs, app, this.ncExtents, true);

      // Mientras se pintaba ha empezado otra construcción: sus capas sustituyen a estas
      // (ya las quitó del mapa su safelyRemoveUncertaintyLayers)
      if (buildId !== this.uncertaintyBuildId) return;

      // Si buildImages falló internamente (p.ej. fichero .bin inexistente), las capas quedan
      // sin source. Limpiar y desactivar para no reintentar en cada cambio de zoom.
      const hasData = builtLayers.some(l => (l as any).getSource() !== null);
      if (!hasData) {
        builtLayers.forEach(l => this.map.getLayers().remove(l));
        if (this.uncertaintyLayer === builtLayers) {
          this.safelyRemoveUncertaintyLayers();
          state.uncertaintyLayer = false;
        }
        return;
      }

      // Registrar las capas en LayerManager después de construirlas
      lmgr.setUncertaintyLayer(builtLayers);

      // Mostrar directamente sin fade (el fade es solo para toggle manual del usuario)
      if (state.uncertaintyLayer) {
        builtLayers.forEach(layer => {
          layer.setOpacity(1);
          layer.setVisible(true);
          layer.changed();
        });
      }
    }
  }

  private safelyRemoveUncertaintyLayers(): void {
    if (this.uncertaintyLayer && Array.isArray(this.uncertaintyLayer)) {
      this.uncertaintyLayer.forEach((layer: ImageLayer<Static> | TileLayer<TileSource>) => {
        if (layer && this.map) {
          try {
            const layers = this.map.getLayers();
            if (layers && layers.getArray().includes(layer)) {
              layers.remove(layer);
            }
            if (typeof layer.dispose === 'function') {
              layer.dispose();
            }
          } catch (error) {
            console.warn('Error removing uncertainty layer:', error);
          }
        }
      });
    }
    this.uncertaintyLayer = [];
    // Limpiar también el array en LayerManager
    LayerManager.getInstance().setUncertaintyLayer([]);
  }

  public buildFeatureLayers () {
    this.glmgr = GeoLayerManager.getInstance();
    let self = this
    Object.entries(this.renderers).forEach(([key, renderer]) => {
      if(!renderer.startsWith("~") && !renderer.startsWith("-") && renderer != this.defaultRenderer){
        const folders = this.parent.getParent().getFolders(renderer)
        folders.forEach(folder => { self.ensureGeoLayer(folder) })
      }
    } )
  }

  // Capas GeoJSON cuya descarga está en curso, para no pedir dos veces el mismo fichero
  private geoLayerLoads: { [folder: string]: Promise<CsOpenLayerGeoJsonLayer | undefined> } = {};

  /**
   * Devuelve la capa GeoJSON de la carpeta y la carga si todavía no lo está.
   * buildFeatureLayers() solo precarga los soportes habilitados al iniciar el mapa;
   * los que el visor habilita después (p. ej. Provincia en climatología en EPM,
   * o los soportes de drought-monitor) se cargan aquí la primera vez que se eligen.
   */
  private ensureGeoLayer(folder: string): Promise<CsOpenLayerGeoJsonLayer | undefined> {
    const existing = this.glmgr.getGeoLayer(folder);
    if (existing) return Promise.resolve(existing);
    if (!this.geoLayerLoads[folder]) {
      this.geoLayerLoads[folder] = loadGeoJsonData(folder)
        .then(geoJsonData => {
          this.glmgr.addGeoLayer(folder, geoJsonData, this.map, this, (feature, event) => { this.onFeatureClick(feature, folder, event) })
          return this.glmgr.getGeoLayer(folder);
        })
        .catch((error): undefined => {
          console.error('Error: ', error);
          delete this.geoLayerLoads[folder];
          return undefined;
        });
    }
    return this.geoLayerLoads[folder];
  }

  public async setDate(dateIndex: number, state: CsViewerData): Promise<void> {
    try {
      if (isWmsEnabled) {
        if (this.dataWMSLayer) {
          this.dataWMSLayer.updateParams({
            "time": state.times[state.selectedTimeIndex],
            STYLES: undefined,
            SLD_BODY: this.getSld()
          });
          this.dataWMSLayer.refresh();
        }
      } else {
        await this.buildDataTilesLayers(state, this.parent.getParent().getTimesJs());
      }
    } catch (error) {
      console.error('Error in setDate:', error);
    }
  }

  // Enhanced updateRender with better error handling
  async updateRender(support: string): Promise<void> {
    try {
      let state = this.parent.getParent().getState();

      // Safely hide existing layers
      if (this.featureLayer && typeof this.featureLayer.hide === 'function') {
        this.featureLayer.hide();
        this.featureLayer = null;
      }

      if (this.contourLayer && typeof this.contourLayer.hide === 'function') {
        this.contourLayer.hide();
        this.contourLayer = null;
      }

      if (!this.renderers.slice(0, 6).includes(support)) {
        console.error("Render " + support + " not supported");
        return;
      }

      // Se asigna antes de montar la capa: initializeFeatureLayer() elige el estilo
      // con lastSupport y, si aún tuviera el soporte anterior (p. ej. Estaciones),
      // pintaría provincias/CCAA con el estilo de puntos y la capa saldría vacía.
      this.lastSupport = support;

      switch (support) {
        case this.renderers[1]:
          break;

        case this.renderers[0]:
          await this.setupStationRenderer(state, support);
          break;

        case this.renderers[2]:
        case this.renderers[3]:
        case this.renderers[4]:
        case this.renderers[5]:
          await this.setupRegionRenderer(state, support);
          break;
      }

      await this.finalizeRenderUpdate();

    } catch (error) {
      console.error('Error in updateRender:', error);
    }
  }

  private async setupStationRenderer(state: CsViewerData, support: string): Promise<void> {

    if (this.selectInteraction) {
      this.map.removeInteraction(this.selectInteraction);
      this.selectInteraction = null;
    }
    if (this.hoverInteraction) {
      this.map.removeInteraction(this.hoverInteraction);
      this.hoverInteraction = null;
    }

    this.safelyRemoveDataLayers();

    const remainingLayers = this.map.getLayers().getArray().filter(layer => {
      return this.dataTilesLayer.includes(layer as any);
    });

    if (remainingLayers.length > 0) {
      remainingLayers.forEach(layer => {
        this.map.getLayers().remove(layer);
      });
    }

    if (this.uncertaintyLayer && this.uncertaintyLayer.length > 0) {
      this.uncertaintyLayer.forEach((layer) => {
        if (layer) {
          layer.setVisible(false);
          const layers = this.map.getLayers();
          if (layers && layers.getArray().includes(layer)) {
            layers.remove(layer);
          }
        }
      });
    }

    const folders = this.parent.getParent().getFolders(support);

    if (!folders || folders.length === 0) {
      console.error(' No folders found');
      throw new Error(`No folders found for support: ${support}`);
    }

    const folder = folders[0];

    this.featureLayer = await this.ensureGeoLayer(folder);

    if (!this.featureLayer) {
      console.error('Failed to get geo layer');
      throw new Error(`Failed to get geo layer for ${folder}`);
    }

    this.featureLayer.indexData = null;

    return new Promise((resolve, reject) => {
      const combinedData: any = {};
      let filesLoaded = 0;

      const timesJs = this.parent.getParent().getTimesJs();
      const portions = timesJs.portions[state.varId] || ['_pen', '_can'];
      const totalFiles = portions.length;

      portions.forEach((portion: string) => {
        const portionVarId = state.varId + portion;

        const csvCallback: CsvDownloadDone = (data: any, filename: string, type: string) => {

          if (data && Object.keys(data).length > 0) {
            // Combinar los datos
            Object.keys(data).forEach(key => {
              combinedData[key] = data[key];
            });
          }

          filesLoaded++;

          // Cuando se hayan cargado todos los archivos
          if (filesLoaded === totalFiles) {

            if (Object.keys(combinedData).length === 0) {
              console.error('No data received from any file');
              reject('No data received');
              return;
            }

            try {
              if (this.featureLayer && typeof this.featureLayer.show === 'function') {
                // Asignar datos combinados
                this.featureLayer.indexData = combinedData;

                // Obtener índice del renderer
                const rendererIndex = this.renderers.indexOf(support);

                if (rendererIndex === -1) {
                  reject('Renderer not found');
                  return;
                }

                // Mostrar la capa de estaciones
                this.featureLayer.show(rendererIndex);

                

                if (this.dataTilesLayer && this.dataTilesLayer.length > 0) {
                 
                   const currentOpacity = this.dataTilesLayer[0]?.getOpacity?.() ?? 1;
                          const mapLayers = this.map.getLayers();
    if (this.featureLayer.geoLayer) {
        this.featureLayer.geoLayer.setOpacity(currentOpacity);
    }
           

                  this.dataTilesLayer.forEach((layer, i) => {
                    if (layer) {
                      layer.setVisible(false);
                      layer.setOpacity(0);

                      // Remover del mapa
                      if (mapLayers && mapLayers.getArray().includes(layer)) {
                        try {
                          mapLayers.remove(layer);
                        } catch (e) {
                          console.warn('Could not remove layer', i);
                        }
                      }
                    }
                  });
                }

                // Forzar zIndex alto para la capa de estaciones
                if (this.featureLayer.geoLayer) {
                  this.featureLayer.geoLayer.setZIndex(9999);
                  this.featureLayer.geoLayer.setVisible(true);
                }

                this.map.render();
                setTimeout(() => {
                  this.map.render();
                }, 100);
                resolve();
              } else {
                console.error('featureLayer.show not available');
                reject('featureLayer.show not available');
              }
            } catch (error) {
              console.error('[setupStationRenderer] ✗ ERROR in setup:', error);
              reject(error);
            }
          }
        };

        const time = state.times[state.selectedTimeIndex];
        downloadXYbyRegion(time, state.selectedTimeIndex, folder, portionVarId, csvCallback);
      });
    });
  }

  private async setupRegionRenderer(state: CsViewerData, support: string): Promise<void> {
    if (this.selectInteraction) {
      this.map.removeInteraction(this.selectInteraction);
      this.selectInteraction = null;
    }
    if (this.hoverInteraction) {
      this.map.removeInteraction(this.hoverInteraction);
      this.hoverInteraction = null;
    }

    this.safelyRemoveDataLayers();

    let folders = this.parent.getParent().getFolders(support);
    if (!folders || folders.length === 0) {
      throw new Error(`No folders found for support: ${support}`);
    }

    let dataFolder = this.selectDataFolder(folders);

    this.featureLayer = await this.ensureGeoLayer(dataFolder);

    if (this.featureLayer) {
      this.featureLayer.indexData = null;
      let times = typeof (state.times) === 'string' ? state.times : state.times[state.selectedTimeIndex];
      await this.initializeFeatureLayer(times, state.selectedTimeIndex, dataFolder, state.varId);
      this.setupInteractions();
    } else {
      console.warn("featureLayer is undefined for dataFolder:", dataFolder);
    }
  }

  private selectDataFolder(folders: string[]): string {
    if (folders.length <= 1) {
      return folders[0];
    }

    let zoom = this.getZoom();
    if (zoom <= 7) {
      return folders[2] || folders[0];
    } else if (zoom > 7 && zoom <= 10) {
      return folders[1] || folders[0];
    } else {
      return folders[0];
    }
  }

  private createAttributionEl(): void {
    const el = document.createElement('ul');
    el.className = 'ol-attribution';
    document.body.appendChild(el);
    this.attributionEl = el;
    this.updateAttribution();
  }

  private updateAttribution(): void {
    if (!this.attributionEl) return;
    const credit = LayerManager.getInstance().getSelectedCredit();
    this.attributionEl.innerHTML = credit ? `<li>${credit}</li>` : '';
  }

  private async finalizeRenderUpdate(): Promise<void> {
    if (this.featureLayer && typeof this.featureLayer.refresh === 'function') {
      this.featureLayer.refresh();
    }

    let lmgr = LayerManager.getInstance();

    // Safely update terrain layers: show/update selected, hide deselected
    let layersLength = lmgr.getBaseSelected().length;
    for (let i = 0; i < this.terrainLayers.length; i++) {
      const tLayer = this.terrainLayers[i];
      if (!tLayer) continue;
      if (i < layersLength) {
        let tSource = lmgr.getBaseLayerSource(i);
        if (tLayer.getSource() !== tSource) {
          tLayer.setSource(tSource);
        }
        tLayer.setVisible(true);
      } else {
        // Esta capa ya no está seleccionada: ocultarla
        tLayer.setVisible(false);
      }
    }

    // Safely update political layer
    let pLayer = lmgr.getTopLayerOlLayer();
    if (pLayer && this.politicalLayer !== pLayer) {
      if (this.politicalLayer) {
        this.map.removeLayer(this.politicalLayer);
      }
      if (!this.map.getLayers().getArray().includes(pLayer)) {
        pLayer.setZIndex(5000);
        this.map.addLayer(pLayer);
      }
      this.politicalLayer = pLayer;
    }

    let pSource = lmgr.getTopLayerSource();
    if (this.politicalLayer && this.politicalLayer.getSource() !== pSource) {
      this.politicalLayer.setSource(pSource);
      this.politicalLayer.setZIndex(5000);
    }

    this.updateAttribution();
  }

  async initializeFeatureLayer(time: string, timeIndex: number, folder: string, varName: string): Promise<void> {
    return new Promise((resolve, reject) => {
      let openSt: CsvDownloadDone = (data: any, filename: string, type: string) => {
        if (this.featureLayer) {
          this.featureLayer.indexData = data;
          if (this.featureLayer.show) {
            this.featureLayer.show(this.renderers.indexOf(this.lastSupport));
            if (this.dataTilesLayer && this.dataTilesLayer.length > 0) {
    const currentOpacity = this.dataTilesLayer[0]?.getOpacity?.() ?? 1;
    if (this.featureLayer.geoLayer) {
        this.featureLayer.geoLayer.setOpacity(currentOpacity);
    }
}
          }
          resolve();
        } else {
          console.error("featureLayer is undefined in initializeFeatureLayer callback");
          reject("featureLayer is undefined");
        }
      };

      const timesJs = this.parent.getParent().getTimesJs();
      const portions = timesJs.portions[varName] || [];

      if (computedDataTilesLayer) {
        // Los datos se calculan en la App (p.ej. distribución Gumbel en EPM).
        // Las porciones son para la capa de tiles, no para la feature layer.
        this.computeFeatureLayerData(time, folder, varName, openSt);
      } else if (portions.length > 1) {
        // Múltiples porciones geográficas: descargar y combinar
        const { downloadXYbyRegionMultiPortion } = require('./data/ChunkDownloader');
        downloadXYbyRegionMultiPortion(time, timeIndex, folder, varName, portions, openSt);
      } else {
        downloadXYbyRegion(time, timeIndex, folder, varName, openSt);
      }
    });
  }

  private setupInteractions(): void {
    if (this.selectInteraction) {
      this.map.removeInteraction(this.selectInteraction);
      this.selectInteraction = null;
    }

    if (this.hoverInteraction) {
      this.map.removeInteraction(this.hoverInteraction);
      this.hoverInteraction = null;
    }

    const self = this;

    const validLayer = (layer: any) => layer != null && typeof layer.getRenderer === 'function' && layer.getRenderer() != null;

    this.hoverInteraction = new Select({
      condition: pointerMove,
      style: null,
      layers: validLayer,
      filter: function (feature, layer) {
        const contourGeoLayer = self.contourLayer?.getGeoLayer?.();
        if (!contourGeoLayer) return true;
        return layer !== contourGeoLayer;
      }
    });

    this.map.addInteraction(this.hoverInteraction);

    this.hoverInteraction.on('select', function (e) {
      e.deselected.forEach(function (feature) {
        feature.set('hover', false);
      });

      e.selected.forEach(function (feature) {
        feature.set('hover', true);
      });
    });

    this.selectInteraction = new Select({
      style: null,
      layers: validLayer,
      filter: function (feature: any, layer: any) {
        const contourGeoLayer = self.contourLayer?.getGeoLayer?.();
        return !contourGeoLayer || layer !== contourGeoLayer;
      }
    });

    this.map.addInteraction(this.selectInteraction);

    this.selectableLayers = this.featureLayer ? [this.featureLayer] : [];
  }


  // Add cleanup method to prevent memory leaks
  public dispose(): void {
    let self = this
    try {
      // Clear timeouts
      if (self.mouseMoveTo) {
        clearTimeout(this.mouseMoveTo);
        this.mouseMoveTo = null;
      }

      // Remove overlays
      if (this.marker) {
        this.map.removeOverlay(this.marker);
      }
      if (this.value) {
        this.map.removeOverlay(this.value);
      }

      // Remove layers safely
      this.safelyRemoveDataLayers();
      this.safelyRemoveUncertaintyLayers();

      // Remove interactions
      if (this.selectInteraction) {
        this.map.removeInteraction(this.selectInteraction);
      }
      if (this.hoverInteraction) {
        this.map.removeInteraction(this.hoverInteraction);
      }

    } catch (error) {
      console.warn('Error during disposal:', error);
    }
  }

  public exportMap(): void {
    const app = this.parent.getParent();
    const state = app.getState();
    const timesJs = app.getTimesJs();
    const proj = this.map.getView().getProjection();

    // Guardar vista actual para restaurarla después
    const currentCenter = this.map.getView().getCenter();
    const currentResolution = this.map.getView().getResolution();

    // Promesa que espera rendercomplete de forma fiable
    const waitForRender = (): Promise<void> => {
      return new Promise<void>((resolve) => {
        this.map.once('rendercomplete', () => resolve());
        this.map.renderSync();
      });
    };

    // Overlay que oculta la navegación temporal del mapa durante la captura
    const mapEl = this.map.getTargetElement() as HTMLElement;

    // Inyectar keyframes solo la primera vez
    if (!document.getElementById('_epm_spinner_style')) {
      const st = document.createElement('style');
      st.id = '_epm_spinner_style';
      st.textContent = '@keyframes _epm_spin{to{transform:rotate(360deg)}}';
      document.head.appendChild(st);
    }

    const overlay = document.createElement('div');
    overlay.style.cssText = [
      'position:absolute', 'inset:0', 'z-index:9999',
      'background:rgba(255,255,255,0.85)',
      'display:flex', 'flex-direction:column',
      'align-items:center', 'justify-content:center', 'gap:14px',
      'pointer-events:all',
    ].join(';');

    const spinner = document.createElement('div');
    spinner.style.cssText = [
      'width:42px', 'height:42px',
      'border:5px solid #d0d8e8',
      'border-top-color:#2c3e50',
      'border-radius:50%',
      'animation:_epm_spin 0.8s linear infinite',
    ].join(';');

    const label = document.createElement('span');
    label.style.cssText = 'font:bold 14px sans-serif;color:#2c3e50';
    label.textContent = app.getTranslation('exportmap_generando_imagen');

    overlay.appendChild(spinner);
    overlay.appendChild(label);
    mapEl.appendChild(overlay);

    const removeOverlay = () => {
      this.exportingMap = false;
      if (overlay.parentNode) overlay.remove();
    };
    const setStatus  = (msg: string) => { label.textContent = msg; };

    const doExport = async () => {
      this.exportingMap = true;
      try {
      // Visor global (p.ej. gams, aridez mundial): no existe una partición
      // Península/Canarias que recortar aparte de los .nc (ver globalMap en
      // Env.ts) — se exporta la vista actual tal cual, sin reencuadrar a
      // España ni añadir el recuadro de Canarias (loadWmsImages/
      // composeExportImage aceptan ambos el bloque Canarias como opcional
      // para este caso, pasando null).
      if (globalMap || !hasCanarias) {
        setStatus(`${app.getTranslation('exportmap_renderizando_mapa')}  (1/3)`);
        await waitForRender();

        const mapSize = this.map.getSize();
        if (!mapSize) { removeOverlay(); return; }
        const mainWidth = mapSize[0];
        const mainHeight = mapSize[1];

        const mainOlCanvas = this.captureOlCanvas(mainWidth, mainHeight);
        const mainViewExtent = this.map.getView().calculateExtent(mapSize);
        const mainBbox4326 = transformExtent(mainViewExtent, proj, 'EPSG:4326');

        setStatus(`${app.getTranslation('exportmap_descargando_fondo')}  (2/3)`);
        this.loadWmsImages(mainBbox4326, mainWidth, mainHeight, null, 0, 0,
          (mainBg) => {
            setStatus(`${app.getTranslation('exportmap_componiendo_imagen')}  (3/3)`);
            this.composeExportImage(
              mainBg, mainOlCanvas, mainWidth, mainHeight,
              null, null, 0, 0,
              state, timesJs, app
            );
            removeOverlay();
          }
        );
        return;
      }

      // Paso 1: Capturar Península + Baleares
      setStatus(`${app.getTranslation('exportmap_renderizando_peninsula')}  (1/4)`);
      const peninsulaExtent4326 = [-10.0, 35.0, 5.0, 44.5];
      const peninsulaExtent = transformExtent(peninsulaExtent4326, 'EPSG:4326', proj);
      const mapSize0 = this.map.getSize();
      const insetLeftPad = mapSize0 ? Math.round(mapSize0[0] * 0.22) : 200;
      this.map.getView().fit(peninsulaExtent, { padding: [10, 35, 10, insetLeftPad] });

      await waitForRender();

      const mapSize = this.map.getSize();
      if (!mapSize) { removeOverlay(); return; }
      const mainWidth = mapSize[0];
      const mainHeight = mapSize[1];

      const mainOlCanvas = this.captureOlCanvas(mainWidth, mainHeight);
      const mainViewExtent = this.map.getView().calculateExtent(mapSize);
      const mainBbox4326 = transformExtent(mainViewExtent, proj, 'EPSG:4326');

      // Paso 2: Capturar Canarias
      setStatus(`${app.getTranslation('exportmap_renderizando_canarias')}  (2/4)`);
      const canariasExtent4326 = [-18.5, 27.4, -13.2, 29.6];
      const canariasExtent = transformExtent(canariasExtent4326, 'EPSG:4326', proj);
      this.map.getView().fit(canariasExtent, { padding: [5, 5, 5, 5] });

      await waitForRender();

      const insetWidth = Math.round(mainWidth * 0.30);
      const insetHeight = Math.round(mainHeight * 0.28);
      const canariasOlCanvas = this.captureOlCanvas(mapSize[0], mapSize[1]);
      const canariasViewExtent = this.map.getView().calculateExtent(mapSize);
      const canariasBbox4326 = transformExtent(canariasViewExtent, proj, 'EPSG:4326');

      // Restaurar vista original
      this.map.getView().setCenter(currentCenter);
      this.map.getView().setResolution(currentResolution);

      // Paso 3: Pedir ambas imágenes WMS al IGN y componer
      setStatus(`${app.getTranslation('exportmap_descargando_fondo')}  (3/4)`);
      this.loadWmsImages(mainBbox4326, mainWidth, mainHeight, canariasBbox4326, insetWidth, insetHeight,
        (mainBg, canBg) => {
          setStatus(`${app.getTranslation('exportmap_componiendo_imagen')}  (4/4)`);
          this.composeExportImage(
            mainBg, mainOlCanvas, mainWidth, mainHeight,
            canBg, canariasOlCanvas, insetWidth, insetHeight,
            state, timesJs, app
          );
          removeOverlay();
        }
      );
      } catch (e) {
        removeOverlay();
        throw e;
      }
    };

    doExport();
  }

  private captureOlCanvas(width: number, height: number): HTMLCanvasElement {
    const capture = document.createElement('canvas');
    capture.width = width;
    capture.height = height;
    const ctx = capture.getContext('2d');

    // Usar el mismo selector que el ejemplo oficial de OL para capturar todas las capas
    // La capa de incertidumbre/significación se crea con className 'uncertainty-layer'
    // (buildUncertaintyLayer), que sustituye a 'ol-layer': sin incluirla, la trama no se exporta
    const olCanvases = this.map.getViewport().querySelectorAll(
      '.ol-layer canvas, canvas.ol-layer, .uncertainty-layer canvas, canvas.uncertainty-layer') as NodeListOf<HTMLCanvasElement>;
    olCanvases.forEach((canvas) => {
      if (canvas.width > 0) {
        ctx.save();
        const parent = canvas.parentNode as HTMLElement;
        const opacity = parent?.style?.opacity || canvas.style.opacity || '1';
        ctx.globalAlpha = opacity === '' ? 1 : parseFloat(opacity);

        const transform = canvas.style.transform;
        let matrix: number[];
        const matrixMatch = transform && transform.match(/^matrix\(([^\(]*)\)$/);
        if (matrixMatch) {
          matrix = matrixMatch[1].split(',').map(Number);
        } else {
          // Fallback para capas HiDPI: la transformación real es el ratio style.width/canvas.width
          const sw = parseFloat(canvas.style.width);
          const sh = parseFloat(canvas.style.height);
          matrix = [
            sw > 0 ? sw / canvas.width : 1, 0, 0,
            sh > 0 ? sh / canvas.height : 1, 0, 0
          ];
        }
        ctx.setTransform(matrix[0], matrix[1], matrix[2], matrix[3], matrix[4], matrix[5]);

        // Aplicar backgroundColor del contenedor si existe (algunos tiles tienen fondo definido)
        if (parent?.style?.backgroundColor) {
          ctx.fillStyle = parent.style.backgroundColor;
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }

        ctx.drawImage(canvas, 0, 0);
        ctx.restore();
      }
    });

    // Restaurar transform a identidad antes de devolver
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    return capture;
  }

  private buildWmsUrlForLayer(url: string, layer: string, bbox4326: number[], width: number, height: number, transparent: boolean): string {
    const base = url.endsWith('?') || url.includes('?') ? url : url + '?';
    return base +
      'SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap' +
      '&LAYERS=' + encodeURIComponent(layer) + '&STYLES=' +
      '&SRS=EPSG:4326' +
      '&BBOX=' + bbox4326.join(',') +
      '&WIDTH=' + width + '&HEIGHT=' + height +
      '&FORMAT=image/png&TRANSPARENT=' + (transparent ? 'true' : 'false');
  }

  private loadWmsImages(
    mainBbox: number[], mainW: number, mainH: number,
    canBbox: number[] | null, canW: number, canH: number,
    callback: (mainBg: CanvasImageSource | null, canBg: CanvasImageSource | null) => void
  ): void {
    // Obtener capas base con info WMS para la exportación. Incluye capas WMS nativas y
    // capas OSM/WMTS que tengan wmsExportUrl configurado (p.ej. ESRI satélite).
    // Si ninguna capa tiene equivalente WMS, usar IGN base como fallback cartográfico.
    let wmsLayers = LayerManager.getInstance().getBaseLayerWmsInfo();
    if (wmsLayers.length === 0) {
      wmsLayers = [{ url: 'https://www.ign.es/wms-inspire/ign-base?', layer: 'IGNBaseTodo', transparent: false }];
    }

    // Load all WMS images for a given bbox and composite them onto a canvas
    const loadComposite = (bbox: number[], w: number, h: number, done: (result: CanvasImageSource | null) => void) => {
      const urls = wmsLayers.map(l => this.buildWmsUrlForLayer(l.url, l.layer, bbox, w, h, l.transparent));
      const images: (HTMLImageElement | null)[] = new Array(urls.length).fill(null);
      let loaded = 0;

      urls.forEach((src, i) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => { images[i] = img; if (++loaded === urls.length) composite(); };
        img.onerror = () => { images[i] = null; if (++loaded === urls.length) composite(); };
        img.src = src;
      });

      const composite = () => {
        const cvs = document.createElement('canvas');
        cvs.width = w;
        cvs.height = h;
        const ctx = cvs.getContext('2d');
        let anyDrawn = false;
        images.forEach(img => {
          if (img) { ctx.drawImage(img, 0, 0, w, h); anyDrawn = true; }
        });
        done(anyDrawn ? cvs : null);
      };
    };

    let mainBg: CanvasImageSource | null = null;
    let canBg: CanvasImageSource | null = null;
    // canBbox null (visores globales, ver exportMap): no hay recuadro de
    // Canarias que pedir, solo se espera la imagen principal.
    const pending = canBbox ? 2 : 1;
    let done = 0;
    const check = () => { if (++done >= pending) callback(mainBg, canBg); };

    loadComposite(mainBbox, mainW, mainH, result => { mainBg = result; check(); });
    if (canBbox) {
      loadComposite(canBbox, canW, canH, result => { canBg = result; check(); });
    }
  }

  private composeExportImage(
    mainBg: CanvasImageSource | null, mainOl: HTMLCanvasElement,
    mainW: number, mainH: number,
    canBg: CanvasImageSource | null, canOl: HTMLCanvasElement | null,
    insetW: number, insetH: number,
    state: any, timesJs: any, app: any
  ): void {
    const titleHeight = 40;
    const padding = 10;
    const insetMargin = 12;
    const insetBorder = 2;

    // Canvas final (sin columna extra a la derecha)
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = mainW;
    exportCanvas.height = mainH + titleHeight;
    const ctx = exportCanvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);

    // --- 1) Fondo WMS Península ---
    if (mainBg) {
      ctx.drawImage(mainBg, 0, titleHeight, mainW, mainH);
    }

    // --- 2) Datos OL Península ---
    ctx.drawImage(mainOl, 0, titleHeight);

    // --- 3) Recuadro Canarias (esquina inferior izquierda) ---
    // Solo aplica a visores de España con partición Península/Canarias
    // (canOl es null en visores globalMap, ver exportMap): ese recuadro no
    // tiene sentido en una vista mundial y se omite por completo.
    if (canOl) {
      const insetX = insetMargin;
      const insetY = titleHeight + mainH - insetH - insetMargin;

      // Fondo blanco + borde
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(insetX - insetBorder, insetY - insetBorder, insetW + insetBorder * 2, insetH + insetBorder * 2);
      ctx.strokeStyle = '#333333';
      ctx.lineWidth = insetBorder;
      ctx.strokeRect(insetX - insetBorder, insetY - insetBorder, insetW + insetBorder * 2, insetH + insetBorder * 2);

      // Fondo WMS Canarias
      if (canBg) {
        ctx.drawImage(canBg, 0, 0, insetW, insetH, insetX, insetY, insetW, insetH);
      }

      // Datos OL Canarias (reescalado al tamaño del recuadro)
      ctx.drawImage(canOl, 0, 0, canOl.width, canOl.height, insetX, insetY, insetW, insetH);

      // Etiqueta "Canarias"
      ctx.fillStyle = '#333333';
      ctx.font = 'bold 11px sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillText('Canarias', insetX + 4, insetY + 3);
    }

    // --- 4) Título ---
    const titleText = app.getExportTitle();

    ctx.fillStyle = '#2c3e50';
    ctx.fillRect(0, 0, exportCanvas.width, titleHeight);
    ctx.fillStyle = '#ffffff';
    ctx.font = EXPORT_HEADER_STYLE.mapTitleFont;
    ctx.textBaseline = 'middle';
    ctx.fillText(titleText, padding, titleHeight / 2);

    // --- 5) Leyenda (superpuesta en la zona izquierda, encima del recuadro de Canarias) ---
    const legendValues = app.getLegendValues();
    const legendText = app.getLegendText();
    if (legendValues && legendText) {
      const mgr = PaletteManager.getInstance();
      const painter = mgr.getPainter();
      const min = Math.min(...legendValues);
      const max = Math.max(...legendValues);

      let legendTitle = app.getExportLegendTitle();

      const legendBoxWidth = 150;
      // El título de la leyenda se parte en varias líneas si no cabe en el recuadro
      ctx.font = 'bold 11px sans-serif';
      const titleLines: string[] = [];
      let currentLine = '';
      for (const word of (legendTitle || '').split(' ')) {
        const test = currentLine ? currentLine + ' ' + word : word;
        if (currentLine && ctx.measureText(test).width > legendBoxWidth - padding * 2) {
          titleLines.push(currentLine);
          currentLine = word;
        } else {
          currentLine = test;
        }
      }
      titleLines.push(currentLine);
      const titleLineH = 14;
      const extraTitleH = (titleLines.length - 1) * titleLineH;

      const itemHeight = Math.min(22, Math.max(14, (mainH * 0.4) / legendValues.length));
      const legendBoxHeight = 24 + extraTitleH + legendValues.length * itemHeight + padding;
      const lx = insetMargin;
      const ly = titleHeight + padding;

      // Fondo semitransparente para la leyenda
      ctx.save();
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(lx, ly, legendBoxWidth, legendBoxHeight);
      ctx.restore();

      // Borde de la leyenda
      ctx.strokeStyle = '#999999';
      ctx.lineWidth = 1;
      ctx.strokeRect(lx, ly, legendBoxWidth, legendBoxHeight);

      let curY = ly + padding;
      ctx.fillStyle = '#333333';
      ctx.font = 'bold 11px sans-serif';
      ctx.textBaseline = 'top';
      titleLines.forEach((line, i) => ctx.fillText(line, lx + padding, curY + i * titleLineH));
      curY += 18 + extraTitleH;

      const colorBoxWidth = legendBoxWidth - padding * 2;

      for (let i = 0; i < legendValues.length; i++) {
        const colorStr = painter.getColorString(legendValues[i], min, max);
        ctx.fillStyle = colorStr;
        ctx.fillRect(lx + padding, curY, colorBoxWidth, itemHeight - 2);

        const text = legendText[i] || '';
        ctx.fillStyle = this.isLightColorForExport(colorStr) ? '#000000' : '#ffffff';
        ctx.font = '10px sans-serif';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, lx + padding + 4, curY + (itemHeight - 2) / 2);
        curY += itemHeight;
      }
    }

    // --- 6) Créditos dentro del mapa (esquina inferior derecha) ---
    this.drawAttributionOverlay(ctx, mainW, mainH + titleHeight);

    // --- 7) Barra de logos (pie) ---
    this.drawLogosAndDownload(exportCanvas, ctx, 'mapa.png');
  }

  /** Dibuja el bloque de créditos superpuesto en la esquina inferior derecha del mapa,
   *  igual que el widget de atribución del visor. */
  private drawAttributionOverlay(ctx: CanvasRenderingContext2D, mapW: number, mapBottom: number): void {
    const pad = 6;
    const fontSize = 10;
    const lineH = fontSize + 4;

    // Líneas de texto: copyright propio + créditos de capas (sin HTML)
    const rawCredit = LayerManager.getInstance().getSelectedCredit();
    const layerCredit = rawCredit.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
    const lines: string[] = [];
    lines.push('\u00A9 ' + exportCopyright);
    if (layerCredit) lines.push(layerCredit);

    ctx.font = `${fontSize}px sans-serif`;
    const maxTextW = Math.max(...lines.map(l => ctx.measureText(l).width));
    const boxW = maxTextW + pad * 2;
    const boxH = lines.length * lineH + pad * 2;
    const boxX = mapW - boxW - 4;
    const boxY = mapBottom - boxH - 4;

    // Fondo semitransparente
    ctx.save();
    ctx.globalAlpha = 0.75;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(boxX, boxY, boxW, boxH);
    ctx.restore();

    // Texto
    ctx.fillStyle = '#333333';
    ctx.font = `${fontSize}px sans-serif`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    lines.forEach((line, i) => {
      ctx.fillText(line, boxX + pad, boxY + pad + i * lineH);
    });
  }

  private drawLogosAndDownload(exportCanvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, filename: string): void {
    const logoImg = document.querySelector('#logo-container img') as HTMLImageElement;
    if (logoImg && logoImg.complete && logoImg.naturalWidth > 0) {
      this.appendLogosBarAndDownload(exportCanvas, ctx, logoImg, filename);
    } else if (logoImg) {
      const clone = new Image();
      clone.crossOrigin = 'anonymous';
      clone.onload = () => this.appendLogosBarAndDownload(exportCanvas, ctx, clone, filename);
      clone.onerror = () => this.downloadCanvas(exportCanvas, filename);
      clone.src = logoImg.src;
    } else {
      this.downloadCanvas(exportCanvas, filename);
    }
  }

  private appendLogosBarAndDownload(srcCanvas: HTMLCanvasElement, srcCtx: CanvasRenderingContext2D, logoImg: HTMLImageElement, filename: string): void {
    const pad = 10;

    // Escalar el logo manteniendo proporción, limitando tanto el ancho
    // disponible como una altura máxima razonable (equivalente al alto del
    // logo en la topbar en pantalla). Escalar solo "al ancho completo del
    // canvas" (como se hacía antes) asume implícitamente un logo muy ancho y
    // bajo tipo banner (el de AEMET, 6060×246px) — con un logo de proporción
    // normal (p.ej. gams) el resultado era una barra de logo desproporcionada,
    // exageradamente alta. Con min() del escalado por ancho y por alto se
    // respeta lo que sea más restrictivo, válido para cualquier proporción.
    const MAX_LOGO_HEIGHT = 70;
    const availableW = srcCanvas.width - pad * 2;
    const scale = Math.min(availableW / logoImg.naturalWidth, MAX_LOGO_HEIGHT / logoImg.naturalHeight);
    const logoW = Math.round(logoImg.naturalWidth * scale);
    const logoH = Math.round(logoImg.naturalHeight * scale);
    const logoBarHeight = logoH + pad * 2;

    // Crear canvas final con espacio para la barra de logos
    const finalCanvas = document.createElement('canvas');
    finalCanvas.width = srcCanvas.width;
    finalCanvas.height = srcCanvas.height + logoBarHeight;
    const fCtx = finalCanvas.getContext('2d');

    // Copiar contenido original
    fCtx.drawImage(srcCanvas, 0, 0);

    // Barra de logos: fondo blanco
    const barY = srcCanvas.height;
    fCtx.fillStyle = '#ffffff';
    fCtx.fillRect(0, barY, finalCanvas.width, logoBarHeight);

    // Línea separadora
    fCtx.strokeStyle = '#cccccc';
    fCtx.lineWidth = 1;
    fCtx.beginPath();
    fCtx.moveTo(0, barY);
    fCtx.lineTo(finalCanvas.width, barY);
    fCtx.stroke();

    // Dibujar logo centrado, escalado al ancho del canvas
    const logoX = pad;
    const logoY = barY + pad;
    fCtx.drawImage(logoImg, logoX, logoY, logoW, logoH);

    this.downloadCanvas(finalCanvas, filename);
  }

  private downloadCanvas(canvas: HTMLCanvasElement, filename: string): void {
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.download = filename;
      link.href = url;
      link.click();
      URL.revokeObjectURL(url);
    });
  }

  private isLightColorForExport(color: string): boolean {
    let r = 200, g = 200, b = 200;
    if (color.startsWith('#')) {
      const hex = color.replace('#', '');
      r = parseInt(hex.substring(0, 2), 16);
      g = parseInt(hex.substring(2, 4), 16);
      b = parseInt(hex.substring(4, 6), 16);
    } else if (color.startsWith('rgb')) {
      const match = color.match(/(\d+)/g);
      if (match) {
        r = parseInt(match[0]);
        g = parseInt(match[1]);
        b = parseInt(match[2]);
      }
    }
    return (r * 0.299 + g * 0.587 + b * 0.114) > 150;
  }
}

export class GeoLayerManager {
  private static instance: GeoLayerManager;
  protected geoLayers: { [key: string]: CsOpenLayerGeoJsonLayer } = {}
  private layerSelected: string[];
  private map: Map;
  private csMap: OpenLayerMap;

  public static getInstance(): GeoLayerManager {
    if (!GeoLayerManager.instance) {
      GeoLayerManager.instance = new GeoLayerManager();
    }
    return GeoLayerManager.instance;
  }

  public addGeoLayer(_folder: string, _data: CsGeoJsonData, _map: Map, _csMap: OpenLayerMap, _onClick: CsGeoJsonClick, isContour: boolean = false) {
    this.map = _map;
    this.csMap = _csMap;
    let options: FeatureManagerOptions = {
      folder: _folder,
      map: _map,
      csMap: _csMap,
      geoJSONData: _data
    }
    this.geoLayers[_folder] = new CsOpenLayerGeoJsonLayer(_folder, _data, _map, _csMap, false, _onClick)
    // if (contours.includes(_folder)) this.geoLayers[_folder+'_contour']= new CsOpenLayerGeoJsonLayer (_folder+'_contour',_data, _map, _csMap, true)
  }

  public getGeoLayer(folder: string): CsOpenLayerGeoJsonLayer {
    return this.geoLayers[folder];
  }
}

export class CsOpenLayerGeoJsonLayer extends CsGeoJsonLayer {
  private map: Map;
  private csMap: OpenLayerMap;
  public geoLayer: Layer;
  private onClick: CsGeoJsonClick;

  private popupOverlay: Overlay
  private popupContent: HTMLDivElement;
  public geoLayerShown: boolean;
  public name: string;
  public url: string;
  public source?: VectorSource;
  public isContour: boolean;
  protected currentFeature: Feature;
  protected selectedFeature: Feature;
  public indexData: ArrayData;
  // Caché de min/max de la leyenda para setFeatureStyle(), ver computeLegendRange().
  private legendRange: { min: number, max: number };
  private legendRangeFor: ArrayData = undefined;

  public rendererIndex: number = -1;

  constructor(_name: string, _geoData: CsGeoJsonData, _map: Map, _csMap: OpenLayerMap, _isContour: boolean, _onClick: CsGeoJsonClick = undefined) {
    super(_geoData)
    this.name = _name;
    this.map = _map;
    this.csMap = _csMap;
    this.onClick = _onClick;
    this.geoLayerShown = false;
    this.setupEventListeners();
    this.isContour = _isContour;
  }

  private setupEventListeners(): void {
    this.map.on("click", (evt: MapBrowserEvent<any>) => {
      if (this.geoLayer == undefined) return;
      if (!this.geoLayerShown) return;
      if (this.csMap.isPointerDragged()) return;
      this.geoLayer.getFeatures(evt.pixel).then((features: FeatureLike[]) => {
        if (this.popupOverlay != undefined) this.popupOverlay.setPosition(undefined)
        if (features.length >= 0 && features[0] != undefined) {
          const rawClicked = this.getFeature(features[0].get('id'));
          // OL Feature real (tiene .set y .setStyle); getFeature devuelve GeoJSON plano
          const olFeature = features[0] as any as Feature;
          const state = this.csMap.getParent().getParent().getState();
          const timesJs = this.csMap.getParent().getParent().getTimesJs();
          // Restaurar estilo de la feature previamente seleccionada
          if (this.selectedFeature && this.selectedFeature !== olFeature) {
            this.selectedFeature.set('selected', false);
            this.selectedFeature.setStyle(
              this.rendererIndex === 0
                ? this.setStationStyle(state, this.selectedFeature, timesJs)
                : this.setFeatureStyle(state, this.selectedFeature, timesJs)
            );
          }
          // Marcar y resaltar la feature clicada
          olFeature.set('selected', true);
          olFeature.setStyle(
            this.rendererIndex === 0
              ? this.setStationStyle(state, olFeature, timesJs)
              : this.setFeatureStyle(state, olFeature, timesJs)
          );
          this.selectedFeature = olFeature;
          this.onClick(rawClicked, evt)
        }
      })
    })

    // const pointerInteraction = new Select({
    //   condition: pointerMove,
    //   style: null  
    // });

    // this.map.addInteraction(pointerInteraction);

    // pointerInteraction.on('select', function(e) {
    //     e.deselected.forEach(function(feature:Feature) {
    //         feature.set('hover', false);
    //     });

    //     e.selected.forEach(function(feature:Feature) {
    //         feature.set('hover', true);
    //     });
    // });
  }

  public show(renderer: number): void {
    if (this.geoLayerShown) return;
    this.rendererIndex = renderer;
    let vectorSource: VectorSource;
    let state: CsViewerData = this.csMap.getParent().getParent().getState();
    let timesJs = this.csMap.getParent().getParent().getTimesJs();
    const geojsonFormat = new GeoJSON();

    if (!this.geoData) {
      console.error('No data available for layer');
      return;
    }

    let myFeatures;
    try {
      myFeatures = geojsonFormat.readFeatures(this.geoData, { featureProjection: olProjection });
    } catch (e) {
      console.error('Error reading features:', e);
      return;
    }

    if (!myFeatures || myFeatures.length === 0) {
      console.warn('No features found in data');
    }

    if (renderer == 0) {
      vectorSource = new VectorSource({
        features: myFeatures,
        wrapX: false
      });

      this.geoLayer = new VectorLayer({
        source: vectorSource,
        style: (feature: Feature) => this.setStationStyle(state, feature, timesJs),
        visible: true,
        zIndex: 1000
      });
    } else {
      // Todas las features, no solo las de la vista actual: si no, lo que
      // queda fuera al crear la capa no se rellena al desplazarse ni en el
      // recuadro de Canarias. Filtrar no ahorraba tiempo (prueba del
      // 13/10/2026: ~7 ms provincias, ~55 ms municipios, con y sin filtro) y
      // OpenLayers ya pinta solo lo que cae en la vista.
      vectorSource = new VectorSource({
        features: myFeatures,
        wrapX: false
      });

      if (this.isContour) {
        this.geoLayer = new VectorLayer({
          source: vectorSource,
          style: contourStyle,
          visible: true,
          zIndex: 2000
        });
      } else {
        this.geoLayer = new VectorLayer({
          source: vectorSource,
          style: (feature: Feature) => this.setFeatureStyle(state, feature, timesJs),
          visible: true,
          zIndex: 999
        });
      }
    }

    if (this.geoLayer) {
      this.map.addLayer(this.geoLayer);
      this.geoLayer.setVisible(true);
      this.geoLayerShown = true;
    } else {
      console.error('Failed to create layer');
    }
  }

  public getGeoLayer(): Layer {
    return this.geoLayer
  }

  public hide(): void {
    if (!this.geoLayer) {
      console.warn('Cannot hide layer - geoLayer is undefined');
      return;
    }
    this.geoLayer.setVisible(false);
    this.geoLayerShown = false;
    this.map.removeLayer(this.geoLayer)
    this.geoLayer = undefined;
    if (this.popupOverlay != undefined) this.popupOverlay.setPosition(undefined)
  }

  public setPopupContent(popup: any, content: HTMLElement, event: any): void {
    if (this.popupOverlay == undefined) {
      this.popupOverlay = new Overlay({
        positioning: 'center-center',
        element: document.createElement('div'),
        stopEvent: false,
      })
      let div = this.popupOverlay.getElement() as HTMLDivElement
      div.classList.add("ol-popup");
      div.setAttribute("role", "popup")
      this.popupContent = document.createElement("div");
      this.popupContent.setAttribute("role", "popup-content")
      div.appendChild(this.popupContent);
      this.map.addOverlay(this.popupOverlay)
    }

    let evt = event as MapBrowserEvent<any>
    if (this.popupContent.children.length > 0) {
      this.popupContent.removeChild(this.popupContent.firstElementChild);
    }
    this.popupContent.appendChild(content)
    this.popupOverlay.setPosition(evt.coordinate)
  }

  public refresh(): void {
    if (this.geoLayerShown) this.geoLayer.changed()
  }

  public setStationStyle(state: CsViewerData, feature: FeatureLike, timesJs: CsTimesJsData): Style {
    let ptr = PaletteManager.getInstance().getPainter();
    let minValue = timesJs.varMin[state.varId]?.[state.selectedTimeIndex];
    let maxValue = timesJs.varMax[state.varId]?.[state.selectedTimeIndex];

    // Si no hay min/max de la rejilla, calcular desde los datos de estaciones
    if (minValue == null || maxValue == null || isNaN(minValue) || isNaN(maxValue) || !isFinite(minValue) || !isFinite(maxValue)) {
      minValue = Number.MAX_VALUE;
      maxValue = -Number.MAX_VALUE;
      Object.values(this.indexData).forEach((v: any) => {
        const num = parseFloat(v);
        if (!isNaN(num) && isFinite(num)) {
          minValue = Math.min(minValue, num);
          maxValue = Math.max(maxValue, num);
        }
      });
      if (minValue === Number.MAX_VALUE) { minValue = -3; maxValue = 3; }
    }

    let targetMin: number = 5;
    let targetMax: number = 20;
    let currentRange = maxValue - minValue;
    let targetRange = targetMax - targetMin;
    let color: string = '#aaaaaa';
    let radius: number = 6;
    let id = feature.getProperties()['id'];
    let id_ant = feature.getProperties()['id_ant'];

    let dataValue = undefined;

    if (this.indexData[id] !== undefined) {
      dataValue = this.indexData[id];
    }
    else if (id_ant && this.indexData[id_ant] !== undefined) {
      dataValue = this.indexData[id_ant];
    }
    else if (id && id.length === 1 && this.indexData['0' + id] !== undefined) {
      dataValue = this.indexData['0' + id];
    }
    else if (id && id.startsWith('0') && this.indexData[id.substring(1)] !== undefined) {
      dataValue = this.indexData[id.substring(1)];
    }
    else if (id_ant && id_ant.length >= 2) {
      const shortCode = id_ant.substring(0, 2);
      if (this.indexData[shortCode] !== undefined) {
        dataValue = this.indexData[shortCode];
      }
    }

    if (dataValue === undefined && id) {
      // Buscar si alguna key del CSV es prefijo del id del GeoJSON
      const matchKey = Object.keys(this.indexData).find(key =>
        id.startsWith(key) || key.startsWith(id)
      );
      if (matchKey !== undefined) {
        dataValue = this.indexData[matchKey];
      }
    }

    const val = dataValue !== undefined ? parseFloat(String(dataValue)) : NaN;
    if (!isNaN(val) && isFinite(val)) {          
        color = ptr.getColorString(val, minValue, maxValue);
        radius = 10;
        if (isNaN(radius) || radius < 3) radius = 3;
    }

    const isHovered = feature.get('hover') || feature.get('selected');

    let imgStation: CircleStyle = new CircleStyle({
      radius: radius,
      fill: new Fill({ color: isHovered ? this.highLightColor(color, 0.2) : color }),
      stroke: new Stroke({ color: '#999', width: 1 }),
    });
    return new Style({ image: imgStation });
  }

  private computeLegendRange(): { min: number, max: number } {
    const legendValues = this.csMap.getParent().getParent().getLegendValues();
    let min: number, max: number;
    if (legendValues && legendValues.length > 0) {
      min = Math.min(...legendValues);
      max = Math.max(...legendValues);
    } else {
      min = Number.MAX_VALUE;
      max = Number.MIN_VALUE;
      Object.values(this.indexData || {}).forEach((value) => {
        if (!isNaN(value as number)) {
          min = Math.min(min, value as number);
          max = Math.max(max, value as number);
        }
      });
    }
    return { min, max };
  }

  public setFeatureStyle(state: CsViewerData, feature: Feature, timesJs: CsTimesJsData): Style {
    // Usar los mismos min/max que la leyenda para que los colores coincidan.
    // Se calculan una vez por cada indexData (cada update() trae un objeto nuevo) y
    // no en cada llamada: esta función se ejecuta por feature en cada repintado y
    // getLegendValues() puede recorrer y ordenar la rejilla entera (p.ej.
    // retorno-lluvias), lo que hacía muy lenta la capa, el hover y el desplazamiento.
    if (this.legendRangeFor !== this.indexData) {
      this.legendRange = this.computeLegendRange();
      this.legendRangeFor = this.indexData;
    }
    const { min, max } = this.legendRange;

    let color: string = 'rgba(0,0,0,0)'; // Transparente por defecto (sin dato → no pinta)
    let id = feature.getProperties()['id'];
    let id_ant = feature.getProperties()['id_ant'];
    let name = feature.getProperties()['name'];
    let ptr = PaletteManager.getInstance().getPainter();

    if (id === null || id === undefined) {
      const isHovered = feature.get('hover');
      if (isHovered) this.map.getTargetElement().style.cursor = 'pointer';
      else this.map.getTargetElement().style.cursor = '';

      return new Style({
        fill: new Fill({ color: '#ffffff00' }), // Transparente
        stroke: new Stroke({
          color: '#999',
        }),
      });
    }

    let dataValue = undefined;

    if (this.indexData[id] !== undefined) {
      dataValue = this.indexData[id];
    }
    else if (id_ant && this.indexData[id_ant] !== undefined) {
      dataValue = this.indexData[id_ant];
    }
    else if (id.length === 1 && this.indexData['0' + id] !== undefined) {
      dataValue = this.indexData['0' + id];
    }
    else if (id.startsWith('0') && this.indexData[id.substring(1)] !== undefined) {
      dataValue = this.indexData[id.substring(1)];
    }
    else if (id_ant && id_ant.length >= 2) {
      const shortCode = id_ant.substring(0, 2);
      if (this.indexData[shortCode] !== undefined) {
        dataValue = this.indexData[shortCode];
      }
    }

    if (dataValue !== undefined && !isNaN(dataValue)) {
      color = ptr.getColorString(dataValue, min, max);
    }

    const isHovered = feature.get('hover') || feature.get('selected');

    if (feature.get('hover')) this.map.getTargetElement().style.cursor = 'pointer';
    else this.map.getTargetElement().style.cursor = '';

    const hasData = color !== 'rgba(0,0,0,0)' && color !== '#ffffff00';
    const hoverColor = isHovered
      ? (hasData ? this.highLightColor(color, 0.2) : 'rgba(255,255,255,0.35)')
      : color;

    return new Style({
      fill: new Fill({ color: hoverColor }),
      stroke: new Stroke({
        color: '#999',
      }),
    });
  }

  public showFeatureValue(data: any, feature: any, pixel: any, pos: CsLatLong): void {
    let state: CsViewerData = this.csMap.getParent().getParent().getState();
    let timesJs = this.csMap.getParent().getParent().getTimesJs();

    if (feature) {
      if (this.rendererIndex === 0) {
        feature.setStyle(this.setStationStyle(state, feature, timesJs));
      } else {
        feature.setStyle(this.setFeatureStyle(state, feature, timesJs));
      }

      const rect = this.map.getViewport().getBoundingClientRect();
      this.csMap.popup.style.left = (rect.left + pixel[0]) + 'px';
      this.csMap.popup.style.top  = (rect.top  + pixel[1]) + 'px';
      this.csMap.popup.hidden = false;

      // Si no hay datos computados, mostrar hint de la app (ej: "Seleccione rango")
      const hint = this.csMap.getParent().getParent().getHoverHintText();
      if (hint && (!data || Object.keys(data).length === 0)) {
        this.csMap.popupContent.innerHTML = `<div>${hint}</div>`;
        this.csMap.popupContent.style.visibility = 'visible';
      } else if (feature !== this.currentFeature) {
        let id = feature.getProperties()['id'];
        let id_ant = feature.getProperties()['id_ant'];
        let name = feature.getProperties()['name'];

        let value: any = undefined;

        if (data[id] !== undefined) {
          value = data[id];
        }
        else if (id_ant && data[id_ant] !== undefined) {
          value = data[id_ant];
        }
        else if (id && id.length === 1 && data['0' + id] !== undefined) {
          value = data['0' + id];
        }
        else if (id && id.startsWith('0') && data[id.substring(1)] !== undefined) {
          value = data[id.substring(1)];
        }
        else if (id_ant && id_ant.length >= 2) {
          const shortCode = id_ant.substring(0, 2);
          if (data[shortCode] !== undefined) {
            value = data[shortCode];
          }
        }

        if (value === undefined) {
          value = 'N/A';
        } else if (isNaN(parseFloat(value))) {
          value = 'N/A';
        } else {
          value = parseFloat(value);
        }

        this.csMap.popupContent.style.visibility = 'visible';
        this.csMap.popupContent.innerHTML = this.formatFeaturePopupValue(name, id, value);
      }
    } else {
      this.csMap.popupContent.style.visibility = 'hidden';
      this.csMap.popup.hidden = true;
    }

    if (this.currentFeature instanceof Feature) {
      if (this.rendererIndex === 0) {
        this.currentFeature.setStyle(this.setStationStyle(state, this.currentFeature, timesJs));
      } else {
        this.currentFeature.setStyle(this.setFeatureStyle(state, this.currentFeature, timesJs));
      }
    }
    this.currentFeature = feature;
  }

  public formatFeaturePopupValue(featureName: string, featureId: any, value: number | string): string {
    if (value === 'N/A' || value === undefined || value === null) {
      return `${featureName}: Sin datos`;
    }

    if (typeof value === 'number') {
      return this.csMap.getParent().getParent().formatPopupValue(featureName + ': ', featureId, '', value);
    }

    return `${featureName}: ${value}`;
  }


  public highLightColor(hex: string, lum: number): string {
    hex = String(hex).replace(/[^0-9a-f]/gi, '');
    if (hex.length < 6) {
      hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    }
    lum = lum || 0;
    var rgb = "#", c, i;
    for (i = 0; i < 3; i++) {
      c = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
      c = Math.round(Math.min(Math.max(0, c + (c * lum)), 255)).toString(16);
      rgb += ("00" + c).slice(c.length);
    }
    return rgb;
  }
}


// interface FeatureManagerOptions {
//   map: Map;
//   maxFeatures?: number;
//   loadThreshold?: number;
//   source: VectorSource;
//   geoJSONData: any; // Your GeoJSON data
// }