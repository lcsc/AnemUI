const _ENV:unknown = process.env.ENV;
const _CS_CONFIG:unknown=process.env.CS_CONFIG;

export const ENV:{[key:string]:any}=_ENV;
export const CS_CONFIG:{[key:string]:any}=_CS_CONFIG;

// Critital Vars
// All Booleans being constant can be used to cut code when optimizing/obfuscating code
export const isWmsEnabled:boolean=ENV.isWmsEnabled;
export const isKeyCloakEnabled:boolean=ENV.isKeyCloakEnabled;
export const isTileDebugEnabled:boolean=ENV.isTileDebugEnabled;

// General params
export const olProjection:string=ENV.olProjection;
export const logo:string=ENV.logo;
export const bottomLogo:string=ENV.bottomLogo !== 'undefined'? ENV.bottomLogo:'';
export const initialZoom:number=ENV.initialZoom;
export const minZoom:number= ENV.minZoom !== 'undefined'? ENV.minZoom:2;
export const ncSignif:number=ENV.ncSignif;
export const locale:string = typeof ENV.locale !== 'undefined'? ENV.locale:'es';
export const hasCookies:boolean = typeof ENV.hasCookies !== 'undefined'? ENV.hasCookies:false;
export const hasInf:boolean = typeof ENV.hasInf !== 'undefined'? ENV.hasInf:false;
export const maxWhenInf:number=typeof ENV.maxWhenInf !== 'undefined'? ENV.maxWhenInf:10;
export const minWhenInf:number=typeof ENV.minWhenInf !== 'undefined'? ENV.minWhenInf:0;
export const computedDataTilesLayer:boolean = ENV.computedDataTilesLayer !== 'undefined'? ENV.computedDataTilesLayer: false;
export const dataSource: string = ENV.dataSource !== 'undefined'? ENV.dataSource:'nc';
export const faviconUrl: string = typeof ENV.faviconUrl !== 'undefined'? ENV.faviconUrl:'https://www.aemet.es/favicon.ico';
export const keycloakUrl: string = typeof ENV.keycloakUrl !== 'undefined'? ENV.keycloakUrl:'https://central.lcsc.csic.es/iam/';
export const keycloakRealm: string = typeof ENV.keycloakRealm !== 'undefined'? ENV.keycloakRealm:'lcsc';
export const keycloakClientId: string = typeof ENV.keycloakClientId !== 'undefined'? ENV.keycloakClientId:'AnemUI-Dev';
export const portalUrl: string = typeof ENV.portalUrl !== 'undefined'? ENV.portalUrl:'https://www.aemet.es/es/serviciosclimaticos/pesc';
// Vacío salvo que el visor lo defina: MenuBar usa entonces la traducción 'volver_portal'
export const portalTitle: string = typeof ENV.portalTitle !== 'undefined'? ENV.portalTitle:'';
// Nombre del layer (LayerConfigEntry.name, ver CsLayers.ts) preseleccionado
// al cargar el mapa, por zoom global/nacional — ver
// LayerManager.initBaseSelected(). Default = comportamiento actual; en visores
// globales (ENV.globalMap) mapa geográfico/político (OpenStreetMap), no satélite.
export const defaultGlobalBaseLayer: string = typeof ENV.defaultGlobalBaseLayer !== 'undefined'? ENV.defaultGlobalBaseLayer
    : (ENV.globalMap ? 'Mapa global OpenStreet Map' : 'Foto satélite global ARCGIS');
export const defaultNationalBaseLayer: string = typeof ENV.defaultNationalBaseLayer !== 'undefined'? ENV.defaultNationalBaseLayer:'Mapa LIDAR nacional (PNOA)';
// Texto de copyright superpuesto en la esquina del mapa exportado/impreso
// (ver OpenLayersMap.drawAttributionOverlay). Default = AEMET (comportamiento
// actual de VisorServiciosClimaticos); Visores-LCSC lo fija a su propia
// atribución (LCSC – CSIC).
export const exportCopyright: string = typeof ENV.exportCopyright !== 'undefined'? ENV.exportCopyright:'AEMET – CSIC PTI-Clima';
// Cabecera oscura del gráfico exportado (Graph.getExportHeaderLines): por
// defecto arma "tpSupport - varName - subVarName" (CsViewerData genérico).
// Para visores cuyo modelo de estado no encaja en ese esquema genérico (p.ej.
// gams: varName es una constante interna no seleccionable, y el trío no
// refleja lo que el usuario ve elegido) se puede desactivar del todo — el
// título/coordenadas del propio gráfico (dygraph-title) ya se exportan aparte
// y no dependen de este flag.
export const exportShowGraphHeader: boolean = typeof ENV.exportShowGraphHeader !== 'undefined'? ENV.exportShowGraphHeader:true;
// Título del gráfico en la cabecera oscura del descargado, no dentro del gráfico (regla de
// epm y etm). Lo activan los visores de VisorServiciosClimaticos; sin él, como hasta ahora.
export const exportTitleInHeader: boolean = typeof ENV.exportTitleInHeader !== 'undefined'? ENV.exportTitleInHeader:false;

// Defines the appearance of the display -- Default values
export const hasButtons:boolean = typeof ENV.hasButtons !== 'undefined'? ENV.hasButtons:true;
export const hasSubTitle:boolean = typeof ENV.hasSubTitle !== 'undefined'? ENV.hasSubTitle:true;
export const hasSpSupport:boolean = typeof ENV.hasSpSupport !== 'undefined'? ENV.hasSpSupport:true;
export const hasVars:boolean = typeof ENV.hasVars !== 'undefined'? ENV.hasVars:true;
export const hasSubVars:boolean = typeof ENV.hasSubVars !== 'undefined'? ENV.hasSubVars:false;
export const hasTpSupport:boolean = typeof ENV.hasTpSupport !== 'undefined'? ENV.hasTpSupport:false;
export const hasSelection:boolean = typeof ENV.hasSelection !== 'undefined'? ENV.hasSelection:false;
export const hasSelectionParam:boolean = ENV.hasSelectionParam || false;
export const hasUnits:boolean = ENV.hasUnits || false;
export const varHasPopData:boolean = typeof ENV.varHasPopData !== 'undefined'? ENV.varHasPopData:false;
export const sbVarHasPopData:boolean = typeof ENV.sbVarHasPopData !== 'undefined'? ENV.sbVarHasPopData:false;
export const hasDownload:boolean = typeof ENV.hasDownload !== 'undefined'? ENV.hasDownload:true;
export const disableDownload:boolean = typeof ENV.disableDownload !== 'undefined'? ENV.disableDownload:false;
export const avoidMinimize:boolean = typeof ENV.avoidMinimize !== 'undefined'? ENV.avoidMinimize:false;
export const showLayers:boolean = typeof ENV.showLayers !== 'undefined'? ENV.showLayers:true;
export const intValues:boolean = ENV.intValues !== 'undefined'? ENV.intValues:false;
export const hasClimatology:boolean = typeof ENV.hasClimatology !== 'undefined'? ENV.hasClimatology:false;
export const logoStyle:string = typeof ENV.logoStyle !== 'undefined'? ENV.logoStyle:'longLogo';
export const maxPaletteValue = typeof ENV.maxPaletteValue !== 'undefined'? ENV.maxPaletteValue:1000;
export const maxPaletteSteps = typeof ENV.maxPaletteSteps !== 'undefined'? ENV.maxPaletteSteps:10;
export const globalMap = typeof ENV.globalMap !== 'undefined'? ENV.globalMap:false;
export const mapExtent: [number, number, number, number] | undefined =
    Array.isArray(ENV.mapExtent) ? ENV.mapExtent as [number, number, number, number] : undefined;
// Visores sin datos en Canarias (ver OpenLayersMap.ts): el mapExtent inicial ya
// debe recortarse a Península+Baleares en el env.js del visor; este flag solo
// evita el margen extra hacia el sur que OpenLayersMap añade por defecto para
// poder centrarse en Canarias. Default = comportamiento actual (con Canarias).
export const hasCanarias: boolean = typeof ENV.hasCanarias !== 'undefined'? ENV.hasCanarias:true;

// Factory Method Pattern
// true = usar factory method (permite override en subclases)
// false = instanciación directa en BaseApp
export interface FactoryMethodsConfig {
    menuBar: boolean;
    leftBar: boolean;
    rightBar: boolean;
    downloadFrame: boolean;
    layerFrame: boolean;
    paletteFrame: boolean;
    dateSelectorFrame: boolean;
    graph: boolean;
}

// Default: todos en false (backward compatible)
const defaultFactoryConfig: FactoryMethodsConfig = {
    menuBar: false,
    leftBar: false,
    rightBar: false,
    downloadFrame: false,
    layerFrame: false,
    paletteFrame: false,
    dateSelectorFrame: false,
    graph: false
};

export const useFactoryMethods: FactoryMethodsConfig =
    typeof ENV.useFactoryMethods !== 'undefined'
        ? { ...defaultFactoryConfig, ...ENV.useFactoryMethods }
        : defaultFactoryConfig;
