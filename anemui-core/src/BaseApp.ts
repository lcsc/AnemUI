import { addChild, mount } from "tsx-create-element";
import { MainFrame } from "./ui/MainFrame";
import { MenuBar, MenuBarListener } from './ui/MenuBar';
import { CsMap } from "./CsMap";
import { DownloadFrame, DownloadIframe, DownloadOptionsDiv } from "./ui/DownloadFrame";
import LayerFrame from './ui/LayerFrame'
import PaletteFrame from "./ui/PaletteFrame";
import { CsLatLong, CsMapEvent, CsMapListener } from "./CsMapTypes";
import { DateSelectorFrame, DateFrameListener } from "./ui/DateFrame";
import { loadLatLongData, loadPopData, PopDataItem } from "./data/CsDataLoader";
import { CsLatLongData, CsTimesJsData, CsViewerData, CsTimeSpan } from "./data/CsDataTypes";
import { CsGraph } from "./ui/Graph";
import { isKeyCloakEnabled, locale, avoidMinimize, maxWhenInf, minWhenInf, hasDownload, hasCookies, computedDataTilesLayer, useFactoryMethods, faviconUrl } from "./Env";
import { InfoDiv, InfoFrame } from "./ui/InfoPanel";
import { CsvDownloadDone, browserDownloadFile, downloadCSVbySt, downloadTimebyRegion, getPortionForPoint } from "./data/ChunkDownloader";
import { downloadTCSVChunked } from "./data/ChunkDownloader";
import { DEF_STYLE_STATIONS, CsOpenLayerGeoJsonLayer, OpenLayerMap } from "./OpenLayersMap";
import { LoginFrame } from "./ui/LoginFrame";
import { PaletteManager } from "./PaletteManager";
import { fromLonLat } from "ol/proj";
import Dygraph from "dygraphs";
import { Style } from 'ol/style.js';
import { FeatureLike } from "ol/Feature";
import LeftBar from "./ui/LeftBar";
import RightBar from "./ui/RightBar";
import Language from "./language/language";
import { renderers, folders, defaultRenderer } from "./tiles/Support";
import CsCookies from "./cookies/CsCookies";
import { trackEvent } from "./cookies/CsAnalytics";


export const zip = require("@zip.js/zip.js");

require("bootstrap-datepicker/dist/css/bootstrap-datepicker3.css")

declare global {
    interface Window { CsViewerApp: BaseApp; }
}

const INITIAL_STATE: CsViewerData = {
    support: defaultRenderer,
    tpSupport: undefined,
    varId: "",
    varName: "",
    times: undefined,
    timeSpan: CsTimeSpan.Date,
    selectedTimeIndex: 0,
    legendTitle: "",
    selection: "",
    selectionParam: 0,
    selectionParamEnable: false,
    climatology: false,
    uncertaintyLayer: false,
    season: "",
    month: "",
    timeSeriesData: undefined,
    computedLayer: false,
    computedData: {},
    xyValue: 0,
    escala: "", 
}


export const TP_SUPPORT_CLIMATOLOGY = 'Climatología'
export const UNCERTAINTY_LAYER = '_uncertainty'
export const PVALUE_LAYER = '_pvalue'
export const OVERLAY_SUFFIXES = [UNCERTAINTY_LAYER, PVALUE_LAYER]
const LEYEND_TITLE = "Leyenda"
const STR_ALL = "Todo"

export type CsViewerAppParam={
    param: string,
    field: string,
    storeFn?: (param: string,field:string, value: any) => boolean,
    validValues?: string[],
    validValueFn?: (param: string,field:string, value: any) => boolean,
    castFn?:(value: any) => any
}

export abstract class BaseApp implements CsMapListener, MenuBarListener, DateFrameListener {

    protected menuBar: MenuBar;
    protected leftBar: LeftBar;
    protected rightBar: RightBar;
    protected csMap: CsMap;
    protected mainFrame: MainFrame;
    protected downloadFrame: DownloadFrame;
    protected layerFrame: LayerFrame;
    protected paletteFrame: PaletteFrame;
    protected dateSelectorFrame: DateSelectorFrame;
    protected lastLlData: CsLatLongData;
    protected graph: CsGraph
    protected infoFrame: InfoFrame
    protected loginFrame: LoginFrame

    protected state: CsViewerData;
    protected timesJs: CsTimesJsData;
    protected infoDiv: InfoDiv;
    protected infoDivMb: InfoDiv;
    protected downloadOptionsDiv: DownloadOptionsDiv;

    protected stationsLayer: CsOpenLayerGeoJsonLayer
    
    protected language: Language;
    protected cookies: CsCookies;
    protected paramsDef?: CsViewerAppParam[];

    protected constructor() {
        this.menuBar = useFactoryMethods.menuBar ? this.createMenuBar() : new MenuBar(this, this);
        this.leftBar = useFactoryMethods.leftBar ? this.createLeftBar() : new LeftBar(this);
        this.rightBar = useFactoryMethods.rightBar ? this.createRightBar() : new RightBar(this);

        this.mainFrame = new MainFrame(this);
        this.downloadFrame = useFactoryMethods.downloadFrame ? this.createDownloadFrame() : new DownloadFrame(this);
        this.layerFrame = useFactoryMethods.layerFrame ? this.createLayerFrame() : new LayerFrame(this);
        this.paletteFrame = useFactoryMethods.paletteFrame ? this.createPaletteFrame() : new PaletteFrame(this);
        this.dateSelectorFrame = useFactoryMethods.dateSelectorFrame ? this.createDateSelectorFrame() : new DateSelectorFrame(this, this);
        this.graph = useFactoryMethods.graph ? this.createGraph() : new CsGraph(this);
        this.infoFrame = new InfoFrame(this);

        this.csMap = new CsMap(this, new OpenLayerMap(), this);

        this.downloadOptionsDiv = new DownloadOptionsDiv(this, "downloadOptionsDiv")
        window.CsViewerApp = this;

        // Favicon común a todos los visores. El HTML generado por
        // HtmlWebpackPlugin no incluye favicon, así que se inyecta aquí.
        // Parametrizable vía Env.faviconUrl (por defecto, el de AEMET).
        let favicon = document.querySelector("link[rel='icon']") as HTMLLinkElement | null;
        if (!favicon) {
            favicon = document.createElement('link');
            favicon.rel = 'icon';
            document.head.appendChild(favicon);
        }
        favicon.href = faviconUrl;

        this.language = Language.getInstance();
        
        if (isKeyCloakEnabled) this.loginFrame = new LoginFrame(this);
        if (hasCookies) this.cookies = new CsCookies(this);
    }

    // Factory Methods: permite a las subclases personalizar la creación de los componentes
    protected createGraph(): CsGraph {
        return new CsGraph(this);
    }

    protected createMenuBar(): MenuBar {
        return  new MenuBar(this, this);
    }

    protected createLeftBar(): LeftBar {
        return new LeftBar(this);
    }

    protected createRightBar(): RightBar {
        return new RightBar(this);
    }

    protected createDownloadFrame(): DownloadFrame {
        return new DownloadFrame(this);
    }

    protected createLayerFrame(): LayerFrame {
        return new LayerFrame(this);
    }

    protected createPaletteFrame(): PaletteFrame {
        return new PaletteFrame(this);
    }

    protected createDateSelectorFrame(): DateSelectorFrame {
        return new DateSelectorFrame(this, this);
    }

    public getMenuBar(): MenuBar {
        return this.menuBar;
    }

    public getSideBar(): LeftBar {
        return this.leftBar;
    }

    public getRightBar(): RightBar {
        return this.rightBar;
    }

    public getMap(): CsMap {
        return this.csMap
    }

    public getDateSelectorFrame(): DateSelectorFrame {
        return this.dateSelectorFrame;
    }

    public getGraph(): CsGraph {
        return this.graph;
    }

    public getPaletteFrame(): PaletteFrame {
        return this.paletteFrame;
    }

    public getLoginFrame(): LoginFrame | undefined {
        return this.loginFrame;
    }

    // LoginFrame lo llama al terminar de iniciar Keycloak.
    public onLoginChange(authenticated: boolean): void {}

    public getTranslation(text:string): string {
        return this.language.getTranslation(text) ;
    }

    public getCode(text:string): string {
        return this.language.getCode(text) ;
    }

    public getMonthName(monthIndex: number, short: boolean = false): string {
        return this.language.getMonthName(monthIndex, short);
    }

    public getLastLlData(): CsLatLongData {
        return this.lastLlData;
    }
    
    public setLanguage(lang:string): void {
        this.language.setDefault(lang) ;
    }

    /**
     * Carga y procesa los datos de popup desde popData.json
     * Utiliza el idioma configurado en Language para seleccionar los campos correctos
     * @param url - URL del archivo popData.json (por defecto 'popData.json')
     * @returns Promise con los datos procesados para el popup
     */
    public async getPopData(url: string = 'popData.json'): Promise<PopDataItem[]> {
        const langPrefix = this.language.getDefault() + '_'; // 'es_' o 'en_'

        const rawData = await loadPopData(url);

        return rawData.map(item => ({
            id: item.id,
            data: {
                [this.language.getTranslation('pop_name')]: item.data[langPrefix + 'name'],
                [this.language.getTranslation('pop_description')]: item.data[langPrefix + 'description'],
                // [this.language.getTranslation('pop_importance')]: item.data[langPrefix + 'importance_of_index'],
                [this.language.getTranslation('pop_time_scale')]: item.data[langPrefix + 'time_scale_applicable'],
                // [this.language.getTranslation('pop_geographic')]: item.data[langPrefix + 'geographic_limitation'],
                [this.language.getTranslation('pop_formula')]: item.data[langPrefix + 'formula'],
                // [this.language.getTranslation('pop_reference')]: item.data[langPrefix + 'reference']
            }
        }));
    }

    public abstract configure(): void;

    private initMap(): void {
        let mapSize = document.getElementById("map").getClientRects()
        if (mapSize[0].height == 0) {
            console.warn("Bug Safari slow render");
            let self = this
            setTimeout(() => { self.initMap() })
            return;
        } else {
            this.csMap.init();
        }
    }

    public async render(): Promise<BaseApp> {
        try {
            // 1. Configuración inicial
            await this.setupInitialConfiguration();
            
            // 2. Renderizado de la estructura base
            this.renderBaseStructure();
            
            // 3. Renderizado de componentes principales (que no dependen de datos)
            this.renderMainComponents();
            
            // 4. Inicialización del mapa y carga de datos
            this.initMap();
            if (this.state.climatology && computedDataTilesLayer) {
                await this.waitForDataLoad()
            }
            
            // 5. Renderizado de componentes que dependen de datos
            this.renderDataDependentComponents();
            
            // 6. Configuraciones finales
            this.finalizeSetup();
            
            return this;
        } catch (error) {
            console.error('Error in render method:', error);
            // Continuar con renderizado básico aunque haya errores
            this.renderFallback();
            return this;
        }
    }
    
    private async setupInitialConfiguration(): Promise<void> {
        // Configuración de zip.js
        zip.workerScriptsPath = "zip_js/";
        zip.configure({
            workerScripts: {
                deflate: [require('@zip.js/zip.js/lib/z-worker')],
                inflate: [require('@zip.js/zip.js/lib/z-worker')]
            }
        });
        
        // Configuración de idioma
        this.setLanguage(locale);
        
        // Inicialización de InfoDiv si es necesario
        if (this.infoDiv == null) {
            this.infoDiv = new InfoDiv(this, "infoDiv");
        }
        if (this.infoDivMb == null) {
            this.infoDivMb = new InfoDiv(this, "infoDiv-mb");
        }
    }
    
    protected renderBaseStructure(): void {
        // Renderizado del frame principal
        mount(this.mainFrame.render(), document.body);
        this.mainFrame.build();
    }
    
    protected renderMainComponents(): void {
        // Componentes que no dependen de datos
        const mainFrameElement = document.getElementById('MainFrame');
        if (!mainFrameElement) {
            throw new Error('MainFrame element not found');
        }
        
        // Menu Bar
        addChild(mainFrameElement, this.menuBar.render());
        this.menuBar.build();
        
        // Left Bar
        addChild(mainFrameElement, this.leftBar.render());
        this.leftBar.build();
        
        // Layer Frame
        const leftBarElement = document.getElementById('LeftBar');
        if (leftBarElement) {
            addChild(leftBarElement, this.layerFrame.render());
            this.layerFrame.build();
        }
        
        // Right Bar
        addChild(mainFrameElement, this.rightBar.render());
        this.rightBar.build();
        
        // Date Selector Frame
        addChild(mainFrameElement, this.dateSelectorFrame.render());
        this.dateSelectorFrame.build();
        
        // Graph
        addChild(mainFrameElement, this.graph.render());
        this.graph.build();
        
        // Info Div
        addChild(mainFrameElement, this.infoDiv.render());
        addChild(mainFrameElement, this.infoDivMb.render());
        
        // Top Right Frame
        const infoElement = document.getElementById('info');
        if (infoElement) {
            const topRightFrame = document.createElement("div");
            topRightFrame.className = "TopRightFrame";
            addChild(infoElement, topRightFrame);
            
            this.infoDiv.build();
            addChild(topRightFrame, this.infoFrame.render());
            this.infoFrame.build();
            
            if (isKeyCloakEnabled) {
                addChild(topRightFrame, this.loginFrame.render());
                this.loginFrame.build();
            }
        }
        const infoMbElement = document.getElementById('info-mobile');
        if (infoMbElement) {
            const topMbRightFrame = document.createElement("div");
            topMbRightFrame.className = "TopRightFrame";
            addChild(infoMbElement, topMbRightFrame);
            
            this.infoDivMb.build();
            addChild(topMbRightFrame, this.infoFrame.render());
            this.infoFrame.build();
            
            if (isKeyCloakEnabled) {
                addChild(topMbRightFrame, this.loginFrame.render());
                this.loginFrame.build();
            }
        }
        
        // Download Options
        addChild(mainFrameElement, this.downloadOptionsDiv.render());
        this.downloadOptionsDiv.build();
        
        // CS Map
        addChild(document.body, this.csMap.render());
            
        // Download Iframe
        addChild(mainFrameElement, DownloadIframe());
    }
    
    protected renderDataDependentComponents(): void {
        // Componentes que necesitan datos cargados
        const rightBarElement = document.getElementById('RightBar');
        if (rightBarElement) {
            // Palette Frame
            addChild(rightBarElement, this.paletteFrame.render());
            this.paletteFrame.build();
            
            // Download Frame
            if (hasDownload) {
                addChild(rightBarElement, this.downloadFrame.render());
                this.downloadFrame.build();
                this.downloadFrame.update();
            }
        }
    }
    
    private finalizeSetup(): void {
        // Estado de partida para el evento de Matomo de cambio de variable
        this.lastTrackedState = this.trackedStateKey();
        // Configuraciones finales
        if (hasCookies) {
            this.cookies.addCookies();
        }
    }
    
    private renderFallback(): void {
        // Renderizado mínimo en caso de error
        console.warn('Using fallback rendering');
        try {
            mount(this.mainFrame.render(), document.body);
            this.mainFrame.build();
        } catch (fallbackError) {
            console.error('Fallback rendering also failed:', fallbackError);
        }
    }
    
    /* private waitForDataLoad(): Promise<void> {
        return new Promise((resolve, reject) => {
            // Si ya hay datos, resolver inmediatamente
            if (this.state.computedData && Object.keys(this.state.computedData).length > 1) {
                resolve();
                return;
            }
            
            let attempts = 0;
            const maxAttempts = 100; // 10 segundos con intervalos de 100ms
            
            const checkInterval = setInterval(() => {
                attempts++;
                
                // Verificar si los datos están disponibles
                if (this.state.computedData && Object.keys(this.state.computedData).length > 1) {
                    clearInterval(checkInterval);
                    resolve();
                    return;
                }
                
                // Timeout de seguridad
                if (attempts >= maxAttempts) {
                    clearInterval(checkInterval);
                    console.warn('Timeout waiting for data to load, proceeding anyway');
                    resolve(); // Resolver aunque no haya datos para continuar
                }
            }, 100);
        });
    } */

    private waitForDataLoad(): Promise<void> {
        return new Promise((resolve, reject) => {
            // Check if we have data for all expected portions
            const expectedPortions = this.timesJs.portions[this.state.varId] || [];
            const hasAllData = expectedPortions.every(portion => 
                this.state.computedData[portion] && 
                this.state.computedData[portion].length > 0
            );
            
            if (hasAllData) {
                resolve();
                return;
            }
            
            let attempts = 0;
            const maxAttempts = 100;
            
            const checkInterval = setInterval(() => {
                attempts++;
                
                // Check again for all portions
                const currentHasAllData = expectedPortions.every(portion => 
                    this.state.computedData[portion] && 
                    this.state.computedData[portion].length > 0
                );
                
                if (currentHasAllData) {
                    clearInterval(checkInterval);
                    resolve();
                    return;
                }
                
                if (attempts >= maxAttempts) {
                    clearInterval(checkInterval);
                    console.warn('Timeout waiting for all portion data, proceeding anyway');
                    resolve();
                }
            }, 100);
        });
    }

    onDragStart(event: CsMapEvent): void {
        if (avoidMinimize) return;
        this.menuBar.minimize();
        this.leftBar.minimize();
        this.downloadFrame.minimize();
        this.paletteFrame.minimize();
        this.dateSelectorFrame.minimize();
        this.infoFrame.minimize();

        if (isKeyCloakEnabled) this.loginFrame.minimize();
    }

    onMapInited(): void {
        //console.log("Div Map Inited")
    }

    onMapLoaded(): void {
        //console.log("Map loaded")
    }

    public onLlDataLoaded(data: CsLatLongData) {
        if (data.value == 0) return;
        this.lastLlData = data;
        this.csMap.showMarker(data.latlng);
        // this.rightBar.enableLatLng(data.latlng)
    }

    public hidePointButtons(): void {
        this.downloadFrame.hidePointButtons()
    }

    public showPointButtons(): void {
        this.downloadFrame.showPointButtons()
    }

    onClick(event: CsMapEvent): Promise<void> {
        this.menuBar.showLoading();
        return loadLatLongData(event.latLong, this.state, this.timesJs)
            .then((data: CsLatLongData) => {
                this.menuBar.hideLoading();
                this.onLlDataLoaded(data);
            })
            .catch((reason: any) => {
                this.menuBar.hideLoading();
            });
    }

    protected getUrlForNC(suffix?: string): string {
        let currUrl = new URL(document.location.toString())
        currUrl.search = "";
        if (this.state.support == defaultRenderer) {
            currUrl.pathname += "nc/data/" + this.state.varId;
            if (suffix != undefined) currUrl.pathname += suffix != "none" ? "_" + suffix : "";
            currUrl.pathname += ".nc";
        } else {
            currUrl.pathname += "data/" + this.getFolders(this.state.support) + "/" + this.state.varId +  ".csv";
        }
        
        return currUrl.toString();
    }

    public downloadNc(suffix?: string): void {
        window.open(this.getUrlForNC(suffix), '_blank');
    }

    public downloadPoint(): void {
        let ncCoords: number[] = fromLonLat([this.lastLlData.latlng.lng, this.lastLlData.latlng.lat], this.timesJs.projection);
        let portion: string = getPortionForPoint(ncCoords, this.timesJs, this.state.varId);
        if (computedDataTilesLayer) this.computeGraphData(this.lastLlData.value, portion, [],browserDownloadFile);
        else downloadTCSVChunked(this.lastLlData.value, this.state.varId, portion, browserDownloadFile);
    }

    public downloadFeature(featureProps:  any = []):void {
        let filename = featureProps['id'] + '-' + featureProps['name'] +'.csv';
        browserDownloadFile(this.state.timeSeriesData, filename, 'text/plain');
    } 

    public downloadPointOptions(): void {
        this.downloadOptionsDiv.openModal();
    }

    // Si un clic en la rejilla abre el gráfico del punto. Por defecto, siempre;
    // los visores sin gráfico en algún modo (GAMS y SAMS en climatología) lo sobrescriben.
    public showsPointGraph(state: CsViewerData): boolean {
        return true;
    }

    public showGraph(params?: { type: 'point' | 'station' | 'region', stParams?: any, folder?: string }) {
        if (!params || params.type === 'point') {
            // Graph for a point (pixel click)
            let open: CsvDownloadDone = (data: any, filename: string, type: string) => {
                this.graph.showGraph(data, this.lastLlData.latlng);
            };
            let ncCoords: number[] = fromLonLat([this.lastLlData.latlng.lng, this.lastLlData.latlng.lat], this.timesJs.projection);
            let portion: string = getPortionForPoint(ncCoords, this.timesJs, this.state.varId);
            if (computedDataTilesLayer) this.computeGraphData(this.lastLlData.value, portion, [], open);
            else downloadTCSVChunked(this.lastLlData.value, this.state.varId, portion, open, true);
        } else if (params.type === 'station') {  // --- Unificar con region ??
            // Graph for a station
            let open: CsvDownloadDone = (data: any, filename: string, type: string) => {
                this.graph.showGraph(data, { lat: 0.0, lng: 0.0 }, params.stParams);
            };
            downloadCSVbySt(params.stParams['id'], this.state.varId, open);
        } else if (params.type === 'region') {
            // Graph for a region
            let open: CsvDownloadDone = (data: any, filename: string, type: string) => {
                this.state.timeSeriesData = data;
                this.graph.showGraph(data, { lat: 0.0, lng: 0.0 }, params.stParams);
            };
            if (computedDataTilesLayer) this.computeGraphData(-1, '_all', params.stParams, open);
            else downloadTimebyRegion(params.folder, params.stParams['id'], this.state.varId, open);
        }
    }

    public getState(): CsViewerData {
        return this.state
    }

    protected setTimesJs(_timesJs: CsTimesJsData, varId: string) {
        this.timesJs = _timesJs;
        //TODO on change
        let timeSpan = this.getTimeSpan(_timesJs.times[varId])
        // let timeIndex = typeof _timesJs.times[varId] === 'string'? 0:_timesJs.times[varId].length - 1
        let timeIndex = timeSpan == CsTimeSpan.Year? 0 : _timesJs.times[varId].length - 1
        let legendTitle: string;
        if (_timesJs.legendTitle[varId] != undefined) {
            const rawTitle = _timesJs.legendTitle[varId];
            const legendValues = Language.getInstance().getTranslation('legendValues');
            legendTitle = (legendValues && typeof legendValues === 'object' && (legendValues as any)[rawTitle]) ? (legendValues as any)[rawTitle] : rawTitle;
        } else {
            legendTitle = LEYEND_TITLE
        }
        let varName: string
        if (_timesJs.varTitle[varId] != undefined) {
            varName = _timesJs.varTitle[varId]
        } else {
            varName = varId
        }
        
        // Detectar capa overlay (incertidumbre o significación)
        let overlayVarId: string | undefined = undefined;
        for (const suffix of OVERLAY_SUFFIXES) {
            if (_timesJs.times[varId + suffix] != undefined) {
                overlayVarId = varId + suffix;
                break;
            }
        }

        if (this.state == undefined) this.state = INITIAL_STATE;
        this.state = {
            ...this.state,
            varId: varId,
            varName: varName,
            times: _timesJs.times[varId],
            timeSpan: timeSpan,
            selectedTimeIndex: timeIndex,
            legendTitle: legendTitle,
            selection: "",
            selectionParamEnable: false,
            // Si la variable no cambia, conservar la preferencia del usuario (no resetear al hacer zoom)
            uncertaintyLayer: this.state.varId === varId
                ? this.state.uncertaintyLayer
                : (overlayVarId != undefined),
            overlayVarId: overlayVarId
        }
    }

    public getTimesJs(): CsTimesJsData {
        return this.timesJs
    }

    public getTimeSpan (time:string[]): CsTimeSpan {
        if(typeof time === 'string') return CsTimeSpan.Year
        let number
        let yearCount = 1
        if (time.length<=12) number = time.length
        else {
            const perYear: { [year: string]: number } = {};
            for (const curr of time) {
                const year = curr.split('-')[0];
                perYear[year] = (perYear[year] || 0) + 1;
            }
            const counts = Object.values(perYear);
            yearCount = counts.length
            number = time.length / yearCount;
            // Si la división no es entera, el primer o el último año está incompleto
            // (p. ej. spei, la única monitorización mensual, cuyo último año llega hasta
            // el último mes calculado) y se toma el número de fechas de un año completo.
            // Solo hasta 12 fechas al año: una serie diaria de varios años sigue siendo Date.
            const maxPerYear = Math.max(...counts);
            if (!Number.isInteger(number) && maxPerYear <= 12) number = maxPerYear;
        }
        // Caso especial: si hay exactamente 365 o 366 elementos totales, es día juliano
        // independientemente de si las fechas cruzan dos años
        if (time.length === 365 || time.length === 366) {
            return CsTimeSpan.Day;
        }

        switch (number) {
            case 1:
                return yearCount > 1 ? CsTimeSpan.YearSeries : CsTimeSpan.Year;
            case 4:
                return CsTimeSpan.Season;
            case 12:
                return CsTimeSpan.Month;
            case 365:
            case 366:
                return CsTimeSpan.Day;
            default:
                return CsTimeSpan.Date;
        }
    }

    
    public safeChangeUrl(): void {
        console.log("safeChangeUrl called");
        if (!this.paramsDef) return ;
        if (this.paramsDef.length == 0) return;
        let newUrl = new URL(document.location.toString())
        
        for (let paramDef of this.paramsDef) {
            
            let paramValue = (this.state as any)[paramDef.field];
            let param = paramDef.param;

            if (paramDef.storeFn && paramDef.storeFn(param, paramDef.field, paramValue) === false) {
                newUrl.searchParams.delete(param);
                continue;
            }
            if (paramValue !== undefined && paramValue !== null) {
                newUrl.searchParams.set(param, this.getCode(paramValue));
            } else {
                newUrl.searchParams.delete(param);
            }
        }

        if (history.replaceState) {
            history.replaceState({}, "", newUrl)
        } else {
            history.pushState({}, "", newUrl)
        }
    }

    public changeUrl(): void {
        let newUrl = new URL(document.location.toString())
        newUrl.searchParams.set("var", this.state.varId)
        newUrl.searchParams.set("ti", this.state.selectedTimeIndex.toString())
        newUrl.searchParams.set("sp", this.state.support)
        newUrl.searchParams.set("tp", this.state.tpSupport)

        if (history.replaceState) {
            history.replaceState({}, "", newUrl)
        } else {
            history.pushState({}, "", newUrl)
        }
    }

    // Valida el soporte espacial ("sp") leído de la URL. "Raster" y "Malla
    // (raster)" son nombres antiguos de "Rejilla" que siguen llegando en
    // enlaces/marcadores viejos. Un sp no válido deja state.support fuera de
    // getRenderers(): updateRender() falla ("Render X not supported") y el
    // hover/tap no muestra el valor de píxel (solo se hace con support ==
    // defaultRenderer). Se traducen los nombres antiguos y cualquier otro valor
    // no válido se sustituye por el actual (state.support). Los visores que
    // sobrescriben fillStateFromUrl() la usan tras su propio decodeParam().
    protected sanitizeSupport(support: string): string {
        const legacySupport: { [old: string]: string } = { "Raster": defaultRenderer, "Malla (raster)": defaultRenderer };
        const value = legacySupport[support] ?? support
        if (this.getRenderers().includes(value)) return value
        console.warn(`El parámetro "sp" de la URL ("${support}") no es válido; usando "${this.state.support}".`)
        return this.state.support
    }

    public fillStateFromUrl(): boolean {
        let ret = false
        let newUrl = new URL(document.location.toString())
        if (newUrl.searchParams.has("var")) {
            ret = true
            this.state.varId = newUrl.searchParams.get("var")
        }
        if (newUrl.searchParams.has("ti")) {
            ret = true
            this.state.selectedTimeIndex = parseInt(newUrl.searchParams.get("ti"))
        }
        if (newUrl.searchParams.has("sp")) {
            ret = true
            const urlSupport = newUrl.searchParams.get("sp")
            this.state.support = this.sanitizeSupport(urlSupport)
            if (this.state.support !== urlSupport) {
                newUrl.searchParams.set("sp", this.state.support)
                history.replaceState({}, "", newUrl)
            }
        }
        if (newUrl.searchParams.has("tp")) {
            ret = true
            this.state.tpSupport = newUrl.searchParams.get("tp")
        }
        return ret
    }

    public safeFillStateFromUrl(): boolean {
        let ret = false;
        if (!this.paramsDef) return ret;
        let newUrl = new URL(document.location.toString());
        for (let paramDef of this.paramsDef) {
            let param = paramDef.param;
            if (newUrl.searchParams.has(param)) {
                console.log(`Found param ${param} in URL, processing...`);
                let value = newUrl.searchParams.get(param);
                if (paramDef.castFn) {
                    value = paramDef.castFn(value);
                }

                // si hay una función de validación, usarla para validar el valor
                if (paramDef.validValueFn){
                    if (!paramDef.validValueFn(param, paramDef.field, value)) {
                        console.warn(`Value ${value} for param ${param} is not valid`);
                        return false;
                    } 
                } else if (paramDef.validValues){
                    if (!paramDef.validValues.includes(value)) {
                        console.warn(`Value ${value} for param ${param} is not valid`);
                        return false;
                    }
                }else{
                    console.warn(`No validValues or validValueFn defined for param ${param}`);
                    continue;
                }
                
                (this.state as any)[paramDef.field] = value;
                ret = true;
            }
        }
        return ret;

    }

    // Evento de Matomo al cambiar variable, soporte o periodo (no en la carga ni al cambiar de fecha)
    private lastTrackedState?: string;
    private trackedStateKey(): string {
        const s = this.state;
        return s.varId + '|' + s.support + '|' + s.tpSupport;
    }
    private trackStateChange(): void {
        const s = this.state;
        const key = this.trackedStateKey();
        if (this.lastTrackedState !== undefined && key !== this.lastTrackedState) {
            trackEvent('Variable', s.varId, [s.support, s.tpSupport].filter(Boolean).join(' · '));
        }
        this.lastTrackedState = key;
    }

    public async update(dateChanged: boolean = false): Promise<void> {
        this.trackStateChange();
        // Al cargar datos nuevos (menú, años, fecha) la transparencia vuelve a 0
        this.layerFrame.resetTransparency();
        // Mismo aviso de carga que al pulsar en el mapa (onClick): solo sale
        // si tarda más de 2 s (MenuBar.showLoading).
        this.menuBar.showLoading();
        try {
            this.menuBar.update();
            this.leftBar.update();
            // Actualizar el DateFrame antes de los awaits del mapa para que el cambio
            // de modo (histórico ↔ climatología) sea inmediato, sin esperar a la carga
            if (!dateChanged) this.dateSelectorFrame.update();

            await this.csMap.updateDate(this.state.selectedTimeIndex, this.state);
            // Sin este await, paletteFrame.update() (línea siguiente) podía
            // ejecutarse mientras updateRender() todavía estaba a mitad de
            // computeFeatureLayerData() — es decir, con computedDataByFeature
            // recién vaciado (self.state.computedDataByFeature = {}) antes de
            // rellenarse. La leyenda se calculaba entonces sobre datos vacíos,
            // no sobre los definitivos.
            await this.csMap.updateRender(this.state.support);

            this.paletteFrame.update();
            this.layerFrame.update();
            this.changeUrl();

        } catch (error) {
            console.error('Error during update:', error);
            // Continue with update even if there's an error
            if (!dateChanged) this.dateSelectorFrame.update();
            this.paletteFrame.update();
             this.layerFrame.update();
            this.changeUrl();
        } finally {
            this.menuBar.hideLoading();
        }
    }

    public getInfoDiv(): InfoDiv {
        return this.infoDiv
    }

    public spatialSelected(index: number, value?: string, values?: string[]): void {
        this.state.support = value;
        this.update();
    }

    public temporalSelected(index: number, value?: string, values?: string[]): void {
        this.state.tpSupport = value;
        this.update();
    }

    public setPalette(palette: string) {
        PaletteManager.getInstance().setSelected(palette);
        this.paletteFrame.update()
    }

    //Methods Handling the Menus
    public abstract varSelected(index: number, value?: string, values?: string[]): void;
    //by default do nothing, only apps that have subVars
    public subVarSelected(index: number, value?: string, values?: string[]): void {}
    public abstract selectionSelected(index: number, value?: string, values?: string[]): void;
    public abstract selectionParamChanged(param: number): void;

    public seasonSelected(index: number, value?: string, values?: string[]): void {
        this.state.season = value;
        this.update( true );
    }

    public monthSelected(index: number, value?: string, values?: string[]): void {}

    // Generic dropdown handling
    public abstract dropdownSelected(dp: string, index: number, value?: string, values?: string[]): void;
    public abstract inputParamChanged(id: string, param: number): void;
    
    public abstract getLegendValues(maxDisplayValue?: number): number[];

    public getLegendText() {
        let ret: string[]
        let vals = this.getLegendValues();
        if (vals == undefined) return undefined;
        ret = [];
        vals.forEach((value) => { ret.push(value.toFixed(2) + "") })
        return ret
    }

    /**
     * Devuelve el texto del título para la exportación del mapa.
     * Los visores pueden sobreescribirlo para incluir campos específicos.
     */
    public getExportTitle(): string {
        const state = this.state;
        const varName = state.varName || '';
        const subVarName = state.subVarName || '';
        const tpSupport = state.tpSupport || '';
        let dateStr = '';
        if (state.times && state.times[state.selectedTimeIndex] !== undefined) {
            dateStr = state.times[state.selectedTimeIndex];
        }
        return [tpSupport, varName, subVarName, dateStr].filter(s => s.length > 0).join(' - ');
    }

    /**
     * Devuelve el título de la leyenda para la exportación del mapa.
     * Los visores pueden sobreescribirlo para adaptar el texto.
     */
    public getExportLegendTitle(): string {
        const rawTitle = this.timesJs?.legendTitle?.[this.state.varId];
        if (rawTitle) {
            const legendValues = Language.getInstance().getTranslation('legendValues');
            return (legendValues && typeof legendValues === 'object' && (legendValues as any)[rawTitle]) ? (legendValues as any)[rawTitle] : rawTitle;
        }
        return this.state.legendTitle || '';
    }

    public async filterValues(values: number[], t: number, varName: string, portion: string): Promise<number[]> {
        if (this.state.selection==STR_ALL)return values;
        for (let i = 0; i < values.length; i++) {
            if (values[i] < this.state.selectionParam) {
                values[i] = NaN;
            }
        }
        return values;
    }

    public notifyMaxMinChanged(): void {
        if (this.timesJs.varMax[this.state.varId][this.state.selectedTimeIndex] == this.timesJs.varMin[this.state.varId][this.state.selectedTimeIndex] ||
            isNaN(this.timesJs.varMax[this.state.varId][this.state.selectedTimeIndex]) ||
            isNaN(this.timesJs.varMin[this.state.varId][this.state.selectedTimeIndex]) ||
            !isFinite(this.timesJs.varMax[this.state.varId][this.state.selectedTimeIndex]) ||
            !isFinite(this.timesJs.varMin[this.state.varId][this.state.selectedTimeIndex])) {
            this.timesJs.varMax[this.state.varId][this.state.selectedTimeIndex] = maxWhenInf;
            this.timesJs.varMin[this.state.varId][this.state.selectedTimeIndex] = minWhenInf;
        }
        this.paletteFrame.update();
        // if (this.stationsLayer != undefined) {
        //     this.stationsLayer.refresh()
        // }
        this.csMap.refreshFeatureLayer()
    }

    /**
     * Verifica si estamos en modo climatología con ciclo temporal (mensual o estacional)
     */
    protected isClimatologyCyclicMode(): boolean {
        return this.state.climatology &&
               (this.state.timeSpan === CsTimeSpan.Day || this.state.timeSpan === CsTimeSpan.Month || this.state.timeSpan === CsTimeSpan.Season);
    }

    public dateDateBack(): void {
        if (this.state.selectedTimeIndex == 0) {
            if (this.isClimatologyCyclicMode()) {
                this.state.selectedTimeIndex = this.state.times.length - 1;
            } else {
                return;
            }
        } else {
            this.state.selectedTimeIndex--;
        }
        this.update()
    }

    public dateDateForward(): void {
        if (this.state.selectedTimeIndex == this.state.times.length - 1) {
            if (this.isClimatologyCyclicMode()) {
                this.state.selectedTimeIndex = 0;
            } else {
                return;
            }
        } else {
            this.state.selectedTimeIndex++;
        }
        this.update()
    }

    private daysDiff(srcDateIndex: number, dstDateIndex: number) {
        let dateSrc = new Date(this.state.times[srcDateIndex])
        let dateDst = new Date(this.state.times[dstDateIndex])
        let src = Date.UTC(dateSrc.getFullYear(), dateSrc.getMonth(), dateSrc.getDate())
        let dst = Date.UTC(dateDst.getFullYear(), dateDst.getMonth(), dateDst.getDate())
        let diff = (dst - src)
        let oneDay = 1000 * 60 * 60 * 24;
        return Math.floor(diff / oneDay);
    }

    public dateEventBack(): void {
        if (this.state.selectedTimeIndex == 0) return;
        let p = this.state.selectedTimeIndex - 1;
        let diff = this.daysDiff(p + 1, p)
        while (diff == -1) {
            p--;
            if (p == 0) return;
            diff = this.daysDiff(p + 1, p);
        }
        this.state.selectedTimeIndex = p;
        this.update()
    }

    public dateEventForward(): void {
        if (this.state.selectedTimeIndex == this.state.times.length - 1) return;
        let p = this.state.selectedTimeIndex + 1;
        let diff = this.daysDiff(p - 1, p)
        while (diff == 1) {
            p++;
            if (p == this.state.times.length - 1) return;
            diff = this.daysDiff(p - 1, p);
        }
        this.state.selectedTimeIndex = p;
        this.update()
    }

    protected daysIntoYear(dateIndex: number): number {
        let date = new Date(this.state.times[dateIndex])
        let now = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
        let start = Date.UTC(date.getFullYear(), 0, 0)
        let diff = (now - start)
        let oneDay = 1000 * 60 * 60 * 24;
        let day = Math.floor(diff / oneDay);
        return day - 1;
    }

    protected getQxxIndex(dateIndex: number): number {
        let date = new Date(this.state.times[dateIndex])
        return date.getMonth();
    }

    public showClimatology(){
        // this.leftBar.showClimFrame(); // -VERSIÓN SIDEBAR_00  (DROPDOWNS)
        this.menuBar.showClimFrame();
        // this.dateSelectorFrame.showClimFrame();
    }

    public hideClimatology(){
        // this.leftBar.hideClimFrame();  // -VERSIÓN SIDEBAR_00  (DROPDOWNS)
        this.menuBar.hideClimFrame();
        // this.dateSelectorFrame.hideClimFrame();
    }

    //Methods to modify the data at will (Change units, filter fillValues,...)

    // Be called after cache, before buildImages
    public transformDataXY(floatArray: number[], t: number, varName: string, portion: string) {
        //Do nothing
    }
    // Be called after Download
    public transformDataT(floatArray: number[], t: number, varName: string, portion: string) {
        //Do nothing
    }

    // Customizable graph in each viewer
    public completeGraph(graph: Dygraph, data: any) {
        //Do nothing
    }

    // Customizable data layer in each viewer    
    public computeLayerData(t: number, varName: string, portion: string): any  {
        //Do nothing
    }

    // Customizable graph data in each viewer
    public computeGraphData(x: number, portion: string, station: any = [], doneCb: CsvDownloadDone): void {
        //Do nothing
    }

    public computeFeatureLayerData(time: string, folder: string, varName: string, doneCb: CsvDownloadDone) {
        //Do nothing
    }

    public getFeatureStyle(feature: FeatureLike): Style {
        return DEF_STYLE_STATIONS;
    }

    public formatPopupValue(text: string, pixelIndex: number, portion: string, value: number): string {
        // Añadidos los parámetros pixelIndex y portion para personalización de la info para datos calculados en App.ts de visor (Ej: EPM, ETM) - NO ELIMINAR
        let formattedValue: string;
        if (value % 1 === 0) {
            formattedValue = value.toString(); // Convierte el número directamente a string sin decimales
        } else {
            formattedValue = value.toFixed(2); // Mantiene 2 decimales para estos casos
        }

        return this.getTranslation('valor_en') + text + formattedValue;
    }

    /** Valor del punto antes de mostrarlo en el popup. Los visores que ocultan zonas
     *  del mapa (p.ej. la máscara de zonas áridas de spei) devuelven NaN para no mostrarlo. */
    public filterPointValue(latLong: CsLatLong, value: number): number {
        return value;
    }

    /** Devuelve el acrónimo del índice para los textos de tercil. Cada visor lo sobrescribe. */
    public getTercilAcronym(): string { return ''; }

    /** Texto descriptivo de un tercil dado un acrónimo. Fuente única de verdad para pixel popup y leyenda. */
    public getTercilDescriptionText(tercilLabel: string, acronimo: string): string {
        const lc = tercilLabel.toLowerCase();
        if (lc === 'inferior')
            return `Se prevé una tendencia hacia valores inferiores a lo normal para el índice ${acronimo}.`;
        if (lc === 'medio')
            return `No se anticipa una tendencia clara; los valores del índice ${acronimo} tienen mayor probabilidad de situarse dentro del rango habitual.`;
        if (lc === 'superior')
            return `Se prevé una tendencia hacia valores superiores a lo normal para el índice ${acronimo}.`;
        return '';
    }

    /**
     * true si el popup debe mostrar el mensaje de la capa overlay (incertidumbre/significación).
     * Por defecto, siempre que la capa esté activa. Los visores pueden sobrescribirlo para
     * mostrarlo solo sobre los píxeles marcados usando state.overlayValue (lo rellena el mapa).
     */
    protected isOverlayMarked(): boolean {
        return this.state.uncertaintyLayer;
    }

    protected formatTercilPopup(tercilLabel: string, acronimo?: string): string {
        const uncertaintyMsg = this.isOverlayMarked()
            ? `<div class="uncertainty-msg">${this.getTranslation('uncertainty_prediction')}</div>`
            : '';
        let descripcionMsg = '';
        const acr = acronimo ?? this.getTercilAcronym();
        if (acr) {
            const texto = this.getTercilDescriptionText(tercilLabel, acr);
            if (texto) descripcionMsg = `<div class="popover-description">${texto}</div>`;
        }
        return `<div>Tercil ${tercilLabel}</div>${descripcionMsg}${uncertaintyMsg}`;
    }

    public getHoverHintText(): string | null { return null; }

    // Metohds to manage renderers & folders
    public setRenderers(rd:number[] = [], remove: boolean = false): string[] {
        if (rd.length > 0 ) this.enableRenderer(rd);
        // else {
            for (let i = 0; i < renderers.length; i++ ){
                if(renderers[i].startsWith("~")){
                    if (remove) {this.removeRenderer(i)} else { this.disableRenderer(i)}
                }
            }
        // }
        return renderers;
    }
    
    public getRenderers(): string[] {
        return renderers;
    }

    public getDefaultRenderer(): string {
        return defaultRenderer;
    }

    public enableRenderer(rd:number[]){
        rd.forEach( i => {
            if(renderers[i].startsWith("~")){
                renderers[i]=renderers[i].substring(1)
            }
        } )
    }

    public disableRenderer(i:number){
        if(! renderers[i].startsWith("~")){
            renderers[i]="~"+renderers[i];
        }
    }

    public removeRenderer(i:number){
        if(! renderers[i].startsWith("-")){
            renderers[i]=renderers[i].substring(1)
        }
        renderers[i]="-"+renderers[i];
    }

    public getFolders(rendererName: string): string[] {
        const rendererIndex = renderers.indexOf(rendererName);
        if (rendererIndex === -1) {
            return []; // Renderer name not found
        }

        const folderIds: string[] = [];
        for (let i = 0; i < folders.renderer.length; i++) {
            if (folders.renderer[i] === rendererIndex) { 
                folderIds.push(folders.folder[i]);
            }
        }
        return folderIds;
    }

     public showPercentileClockForPoint(latlng: CsLatLong, currentValue: number, historicalData: number[]): void {

    }

    /**
     * Resetea la capa de incertidumbre: la oculta y desactiva el checkbox
     * Útil cuando se cambia de contexto (ej: cambiar horizonte de predicción)
     * Usa el método toggleUncertaintyLayer del MenuBar para mantener consistencia
     */
    public resetUncertaintyLayer(): void {
        // Llamar al método del MenuBar que coordina todo el comportamiento
        this.getMenuBar().toggleUncertaintyLayer(false);
    }
}
