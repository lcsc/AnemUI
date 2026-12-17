import { createElement, addChild } from 'tsx-create-element';
//import {DatepickerOptions} from 'bootstrap-datepicker'
import 'bootstrap-datepicker'
// import * as $ from "jquery";
import $ from "jquery";
import 'bootstrap-slider'
import { default as Slider } from 'bootstrap-slider';
import { BaseFrame, BaseUiElement, mouseOverFrame } from './BaseFrame';
import { BaseApp } from '../BaseApp';
import { CsDropdown, CsDropdownListener } from './CsDropdown';
import { CsTimeSpan } from "../data/CsDataTypes";
import { locale } from '../Env';


export interface DateFrameListener {
    seasonSelected(index: number, value?: string, values?: string[]): void;
    monthSelected(index: number, value?: string, values?: string[]): void;
}

type dateHashMap = {
    [key: string]: { [key: string]: { [key: string]: number } }
}

type monthHashMap = {
    [key: string]: { [key: string]:  number } 
}

type yearHashMap = {
    [key: string]: number  
}

export enum DateFrameMode{
    DateFrameDate,
    DateFrameDay,
    DateFrameSeason,
    DateFrameMonth,
    DateFrameYear,
    DateFrameYearSeries,
    ClimFrameDay,
    ClimFrameSeason,
    ClimFrameMonth,
    ClimFrameYear,
    DateFrameDisabled
}

export class DateSelectorFrame extends BaseFrame {
    protected datepickerFrame: HTMLElement; 
    protected datepickerEl: HTMLElement;
    protected datepicker: JQuery<HTMLDivElement>
    protected seasonButton: HTMLElement;
    protected monthButton: HTMLElement;
    protected climatologyFrame: HTMLElement
    protected climTitle: HTMLElement
    protected timeSeriesFrame: HTMLElement
    protected dateIndex: dateHashMap;
    protected monthIndex: monthHashMap;
    protected seasonIndex: monthHashMap;
    protected yearIndex: yearHashMap;
    protected slider: Slider
    protected sliderFrame: HTMLElement 
    protected var: string;
    protected mode: DateFrameMode;
    protected periods: number[]
    protected dates: string[];
    protected years: string[];
    protected months: string[];

    private season: CsDropdown;
    private month: CsDropdown;
    private listener: DateFrameListener;
    private pickerNotClicked: boolean;
    private dateHintEl: HTMLElement;
    private _hintTimeout: ReturnType<typeof setTimeout>;
    
    constructor(_parent: BaseApp, _listener: DateFrameListener) {
        super(_parent)
        this.listener = _listener;
        let self = this
    }

    /**
     * Configura el locale del datepicker según el idioma del sistema
     * Añade traducciones personalizadas si bootstrap-datepicker no las tiene nativas
     */
    private configureDatepickerLocale(): void {
        // bootstrap-datepicker tiene soporte nativo para 'es' e 'en'
        // pero vamos a asegurar que estén correctamente configurados

        // Cast a any para acceder a la propiedad dates que existe en runtime pero no en los tipos
        const datepicker = $.fn.datepicker as any;

        if (locale === 'es' && datepicker && datepicker.dates) {
            // Configuración española personalizada
            datepicker.dates['es'] = {
                days: this.parent.getTranslation('days'),
                daysShort: this.parent.getTranslation('daysShort'),
                daysMin: this.parent.getTranslation('daysMin'),
                months: this.parent.getTranslation('months'),
                monthsShort: this.parent.getTranslation('monthsShort'),
                today: this.parent.getTranslation('today'),
                clear: this.parent.getTranslation('clear'),
                titleFormat: "MM yyyy",
                weekStart: 1
            };
        } else if (locale === 'en' && datepicker && datepicker.dates) {
            // Configuración inglesa (bootstrap-datepicker tiene 'en' por defecto, pero lo aseguramos)
            datepicker.dates['en'] = {
                days: this.parent.getTranslation('days'),
                daysShort: this.parent.getTranslation('daysShort'),
                daysMin: this.parent.getTranslation('daysMin'),
                months: this.parent.getTranslation('months'),
                monthsShort: this.parent.getTranslation('monthsShort'),
                today: this.parent.getTranslation('today'),
                clear: this.parent.getTranslation('clear'),
                titleFormat: "MM yyyy",
                weekStart: 0
            };
        }
    }

    /**
     * Obtiene el código de idioma para bootstrap-datepicker según el locale configurado
     */
    private getDatepickerLanguage(): string {
        // bootstrap-datepicker acepta 'es' o 'en'
        return locale === 'en' ? 'en' : 'es';
    }

    /**
     * Obtiene el formato de fecha para visualización según el locale
     */
    private getDateFormat(): string {
        // Español: dd/mm/yyyy (formato europeo con barras)
        // Inglés: yyyy-mm-dd (formato ISO)
        return locale === 'en' ? 'yyyy-mm-dd' : 'dd/mm/yyyy';
    }

    /**
     * Convierte una fecha del formato yyyy-mm-dd (interno) al formato de visualización
     */
    private formatDateForDisplay(dateStr: string): string {
        if (!dateStr || locale === 'en') {
            return dateStr; // En inglés no hay conversión necesaria
        }

        // Convertir yyyy-mm-dd a dd/mm/yyyy para español
        const parts = dateStr.split('-');
        if (parts.length === 3) {
            return `${parts[2]}/${parts[1]}/${parts[0]}`;
        }
        return dateStr;
    }

    /**
     * Texto del tooltip del slider: para datos anuales (DateFrameYear/YearSeries)
     * solo el año (el mes/día del NC es un relleno fijo sin significado, p.ej.
     * "1957-01-01" -> "1957"), igual que ya renderiza el propio datepicker con
     * su formato "yyyy" (ver updatePicker). Para el resto de modos, el formato
     * habitual según el locale.
     */
    private formatSliderTooltip(dateStr: string): string {
        if (this.mode === DateFrameMode.DateFrameYear || this.mode === DateFrameMode.DateFrameYearSeries) {
            return dateStr.split('-')[0];
        }
        return this.formatDateForDisplay(dateStr);
    }

    public setValidDates(_dates: string[], _varChanged: boolean = false): void {
        // Handle the case where _dates is actually a single string (annual data)
        const times = this.parent.getState().times;

        // CRITICAL FIX: Convert single date string to array format for DateFrame compatibility
        if (typeof times === 'string') {
            this.dates = [times]; // Convert single string to array
        } else if (Array.isArray(_dates) && _dates.length > 0) {
            this.dates = _dates;
        } else {
            this.dates = [];
        }

        // Early exit for disabled mode or no dates
        if (this.dates.length === 0 || this.mode === DateFrameMode.DateFrameDisabled) {
            return;
        }

        // Handle single date case specially
        if (this.dates.length === 1) {
            this.handleSingleDateCase(_varChanged);
            return;
        }

        // Original logic for multi-date arrays
        switch(this.mode) {
            case DateFrameMode.DateFrameDate:
                if (_varChanged) {
                    this.dateIndex = {};
                    for (let i = 0; i < this.dates.length; i++) {
                        const [year, month, day] = this.dates[i].split('-');
                        if (this.dateIndex[year] == undefined) this.dateIndex[year] = {}
                        if (this.dateIndex[year][month] == undefined) this.dateIndex[year][month] = {}
                        this.dateIndex[year][month][day] = i;
                    }
                }
                this.updateDatepicker();
                break;
            case DateFrameMode.DateFrameMonth:
                if (_varChanged) {
                    this.monthIndex = {};
                    this.months = [];
                    for (let i = 0; i < this.dates.length; i++) {
                        const [year, month, day] = this.dates[i].split('-');
                        if (this.monthIndex[year] == undefined) this.monthIndex[year] = {}
                        this.months.push(year + '-' + month);
                        this.monthIndex[year][month]= i;
                    }
                }
                this.updateDatepicker();
                break;
            case DateFrameMode.DateFrameSeason:
                if (_varChanged) {
                    this.seasonIndex = {};
                    this.years = [];
                    let myYear = '1800'
                    for (let i = 0; i < this.dates.length; i++) {
                        const [year, season, day] = this.dates[i].split('-');
                            if (this.seasonIndex[year] == undefined) this.seasonIndex[year] = {}
                                this.seasonIndex[year][season]= i;
                            if (year != myYear) {
                                this.years.push(year);
                                myYear = year;
                            } 
                    }
                }
                this.updateDatepicker();
                if (this.datepicker != undefined) {
                    let [selectedYear, selectedMonth, ] = this.dates[this.parent.getState().selectedTimeIndex].split('-')
                    this.setSeason(selectedMonth)
                }
                break;
            case DateFrameMode.DateFrameYear:
            case DateFrameMode.DateFrameYearSeries:
                if (_varChanged) {
                    this.yearIndex = {};
                    this.years = [];
                    for (let i = 0; i < this.dates.length; i++) {
                        const [year, month, day] = this.dates[i].split('-');
                            this.years.push(year);
                            this.yearIndex[year]= i;
                    }
                }
                this.updateDatepicker();
                break;
            default:
                break;
        }
    }

    private handleSingleDateCase(_varChanged: boolean): void {
        // For single dates, set up minimal index structures
        if (_varChanged) {
            const [year, month, day] = this.dates[0].split('-');
            
            // Initialize all index structures for single date
            this.dateIndex = { [year]: { [month]: { [day]: 0 } } };
            this.monthIndex = { [year]: { [month]: 0 } };
            this.yearIndex = { [year]: 0 };
            this.years = [year];
            this.months = [year + '-' + month];
        }
        
        // Set the datepicker safely for single date
        this.updateDatepicker();
    }

    private updateDatepicker(): void {
        if (this.datepicker == undefined) {
            return;
        }

        try {
            const selectedIndex = this.parent.getState().selectedTimeIndex;
            const safeIndex = Math.min(selectedIndex, this.dates.length - 1);

            switch(this.mode) {
                case DateFrameMode.DateFrameDate:
                    // Convertir formato para visualización en español
                    const displayDate = this.formatDateForDisplay(this.dates[safeIndex]);
                    this.datepicker.datepicker('setDate', displayDate);
                    break;
                case DateFrameMode.DateFrameMonth:
                    if (this.months && this.months.length > 0) {
                        this.datepicker.datepicker('setDate', this.formatDateForDisplay(this.months[safeIndex]));
                        if (this.months.length > 1) {
                            this.datepicker.datepicker('setStartDate', this.formatDateForDisplay(this.months[0]));
                            this.datepicker.datepicker('setEndDate', this.formatDateForDisplay(this.months[this.months.length - 1]));
                        }
                    }
                    break;
                case DateFrameMode.DateFrameSeason:
                    if (this.years && this.years.length > 0) {
                        this.datepicker.datepicker('setDate', this.years[Math.min(safeIndex, this.years.length - 1)]);
                        if (this.years.length > 1) {
                            this.datepicker.datepicker('setStartDate', this.years[0]);
                            this.datepicker.datepicker('setEndDate', this.years[this.years.length - 1]);
                        }
                    }
                    break;
                case DateFrameMode.DateFrameYear:
                case DateFrameMode.DateFrameYearSeries:
                    if (this.years && this.years.length > 0) {
                        const currentYear = this.years[Math.min(safeIndex, this.years.length - 1)];
                        const startYear = this.years[0];
                        const endYear = this.years[this.years.length - 1];

                        // Crear fechas completas para el datepicker
                        this.datepicker.datepicker('setDate', new Date(parseInt(currentYear), 0, 1));
                        if (this.years.length > 1) {
                            this.datepicker.datepicker('setStartDate', new Date(parseInt(startYear), 0, 1));
                            this.datepicker.datepicker('setEndDate', new Date(parseInt(endYear), 11, 31));
                        }
                    }
                    break;
            }

        } catch (error) {
            console.error("Error updating datepicker:", error);
            // Don't throw - just log and continue
        }
    }

    /**
     * Parsea una fecha desde el valor de texto del input según el formato del locale.
     * Fallback para cuando event.date no está disponible en entrada manual.
     */
    private parseDateFromInput(value: string): Date | undefined {
        if (!value) return undefined;
        if (locale === 'en') {
            // yyyy-mm-dd
            const parts = value.split('-');
            if (parts.length === 3) {
                const d = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
                return isNaN(d.getTime()) ? undefined : d;
            }
        } else {
            // dd/mm/yyyy
            const parts = value.split('/');
            if (parts.length === 3) {
                const d = new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0]));
                return isNaN(d.getTime()) ? undefined : d;
            }
        }
        return undefined;
    }

    /**
     * Muestra un aviso de texto encima del calendario o del selector de fecha.
     * Si hay un datepicker dropdown visible lo posiciona 15px por encima de él;
     * si no, usa la posición por defecto (junto al input).
     */
    public showDateHint(msg: string, autohideMs: number = 4000): void {
        if (!this.dateHintEl) return;
        this.dateHintEl.textContent = msg;

        // Mostrar oculto para poder medir el alto
        this.dateHintEl.style.visibility = 'hidden';
        this.dateHintEl.classList.remove('hidden');
        const hintH = this.dateHintEl.offsetHeight || 34;

        const picker = document.querySelector('.datepicker.datepicker-dropdown') as HTMLElement;
        if (picker) {
            const r = picker.getBoundingClientRect();
            this.dateHintEl.style.position = 'fixed';
            this.dateHintEl.style.top  = (r.top - hintH - 15) + 'px';
            this.dateHintEl.style.left = (r.left + r.width / 2) + 'px';
            this.dateHintEl.style.transform = 'translateX(-50%)';
            this.dateHintEl.style.margin = '0';
        } else {
            // Sin calendario abierto (entrada manual): encima del input del picker
            const input = this.datepickerEl?.querySelector('input') as HTMLElement;
            if (input) {
                const r = input.getBoundingClientRect();
                this.dateHintEl.style.position = 'fixed';
                this.dateHintEl.style.top  = (r.top - hintH - 15) + 'px';
                this.dateHintEl.style.left = (r.left + r.width / 2) + 'px';
                this.dateHintEl.style.transform = 'translateX(-50%)';
                this.dateHintEl.style.margin = '0';
            }
        }

        this.dateHintEl.style.visibility = '';
        clearTimeout(this._hintTimeout);
        this._hintTimeout = setTimeout(() => {
            if (this.dateHintEl) this.dateHintEl.classList.add('hidden');
        }, autohideMs);
    }

    /**
     * Navega a un índice de fecha: actualiza slider, estado y carga los datos.
     */
    private navigateToIndex(index: number): void {
        if (index >= 0 && index !== this.parent.getState().selectedTimeIndex) {
            this.slider.setValue(index, false, false);
            this.parent.getState().selectedTimeIndex = index;
            this.parent.update(true);
        }
    }

    /**
     * Busca el índice de la fecha válida más cercana en this.dates.
     * Usado cuando el usuario escribe una fecha sin datos (gris).
     */
    private findNearestDateIndex(date: Date): number {
        if (!this.dates || this.dates.length === 0) return -1;
        const target = date.getTime();
        let nearestIndex = 0;
        let minDiff = Infinity;
        for (let i = 0; i < this.dates.length; i++) {
            const d = new Date(this.dates[i]);
            const diff = Math.abs(d.getTime() - target);
            if (diff < minDiff) {
                minDiff = diff;
                nearestIndex = i;
            }
        }
        return nearestIndex;
    }

    private indexOfDate(date:Date):number{
        if (date==undefined) return -1;
        let year: string;
        let month: string;
        let season: string;
        let day: string;
        year = date.getFullYear() + ""
        month = ("0" + (date.getMonth() + 1)).slice(-2)
        season = month
        day = date.getDate() + "";
        switch(this.mode) {
            case DateFrameMode.DateFrameDate:
                if (this.dateIndex == undefined) return -1;
                if (day.length == 1) day = "0" + day;
                if (month.length == 1) month = "0" + month;
                if (this.dateIndex[year] == undefined) return -1;
                if (this.dateIndex[year][month] == undefined) return -1;
                if (this.dateIndex[year][month][day] == undefined) return -1;
                return this.dateIndex[year][month][day];
            case DateFrameMode.DateFrameMonth:
                if (this.monthIndex == undefined) return -1;
                if (this.monthIndex[year] == undefined) return -1;
                if (this.monthIndex[year][month] == undefined) return -1;
                return this.monthIndex[year][month];
            case DateFrameMode.DateFrameSeason:
                if (this.seasonIndex == undefined) return -1;
                let lastDate =  new Date(this.dates[this.dates.length - 1])
                if (this.seasonIndex[year] == undefined) year = lastDate.getFullYear() +"";
                if (this.seasonIndex[year][season] == undefined) season = (lastDate.getMonth() + 1) + ""
                return this.seasonIndex[year][season];
            case DateFrameMode.DateFrameYear:
            case DateFrameMode.DateFrameYearSeries:
                if (this.yearIndex == undefined) return -1;
                if (this.yearIndex[year] == undefined) return -1;
                return this.yearIndex[year];
        }
    }

    private isDateValid(date: Date): boolean {
        let index=this.indexOfDate(date)
        return index >= 0;
    }
    
    private isMonthValid(date:Date):boolean{
        if (this.dateIndex == undefined) return false;
        let year: string;
        let month: string;
        year = date.getFullYear() + ""
        month = (date.getMonth() + 1) + ""
        if (month.length == 1) month = "0" + month;
        if (this.dateIndex[year] == undefined) return false;
        if (this.dateIndex[year][month] == undefined) return false;
        return true
    }

    private isYearValid(date:Date):boolean{
        if (this.mode === DateFrameMode.DateFrameYear || this.mode === DateFrameMode.DateFrameYearSeries) {
            const year = date.getFullYear().toString();
            return this.yearIndex && this.yearIndex[year] !== undefined;
        }

        if (this.dateIndex == undefined) return false;
        let year: string;
        year = date.getFullYear() + ""
        if (this.dateIndex[year] == undefined) return false;
        return true
    }

    public dateDateBack() {
        this.pickerNotClicked = true;
        this.parent.dateDateBack();
    }

    public dateDateForward() {
        this.pickerNotClicked = true;
        this.parent.dateDateForward();
    }

    public seasonSelected(index: number, value?: string, values?: string[]): void {
        this.season.config(true, value);
        let [selectedYear,,] = this.dates[this.parent.getState().selectedTimeIndex].split('-')
        let selectedSeason = this.getSeason(value)
        let selectedDate = new Date(selectedYear + '-' +selectedSeason)
        let dateIndex = this.indexOfDate(selectedDate)
        if(dateIndex>=0 && dateIndex!=this.parent.getState().selectedTimeIndex){
            this.slider.setValue(dateIndex,false,false)
            this.parent.getState().selectedTimeIndex=dateIndex;
            this.parent.update(true);
        }
    };

    private getSeason(season: string): string {
        const translations: any = this.parent.getTranslation('season');

        switch (season.trim()) {
            case translations[1]:
                return '04'
            case translations[2]:
                return '07'
            case translations[3]:
                return '10'
            default:
                return '01'
        }
    }

    public setSeason (seasonId: string) {
        const translations: any = this.parent.getTranslation('season');
        let season: string;
        switch (seasonId) {
            case '04':
                season = translations[1];
                break;
            case '07':
                season = translations[2];
                break;
            case '10':
                season = translations[3];
                break;
            default:
                season = translations[0];
                break;
        }
        this.season.config(true, season);
    }

    public monthSelected(index: number, value?: string, values?: string[]): void {
        this.month.config(true, value);
        let [selectedYear, selectedMonth,] = this.dates[this.parent.getState().selectedTimeIndex].split('-')
        let selectedDate = new Date(selectedYear + '-' +selectedMonth)
        let dateIndex = this.indexOfDate(selectedDate)
        if(dateIndex>=0 && dateIndex!=this.parent.getState().selectedTimeIndex){
            this.slider.setValue(dateIndex,false,false)
            this.parent.getState().selectedTimeIndex=dateIndex;
            this.parent.update(true);
        }
    };

    public updatePicker():any {
        if (this.datepickerFrame.children.length > 0) {
            while (this.datepickerFrame.firstChild) {
                this.datepickerFrame.removeChild(this.datepickerFrame.firstChild);
            }
        }
        let options: DatepickerOptions;
        let pickerId: string
        // Aquí y no solo en build(): hay visores (amm) que sobrescriben build() sin llamar a super.build()
        this.configureDatepickerLocale();
        const datepickerLang = this.getDatepickerLanguage();
        const dateFormat = this.getDateFormat();
        const weekStart = locale === 'en' ? 0 : 1; // Inglés: domingo=0, Español: lunes=1

        switch(this.mode) {
            case DateFrameMode.DateFrameDate:
                options = {
                    format: dateFormat,
                    autoclose: true,
                    beforeShowDay: (date: Date) => this.isDateValid(date),
                    beforeShowMonth:(date: Date) => this.isMonthValid(date),
                    beforeShowYear:(date: Date) => this.isYearValid(date),
                    maxViewMode:'years',
                    language: datepickerLang,
                    weekStart: weekStart,
                }
                pickerId = 'datePicker'
                break;
            case DateFrameMode.DateFrameMonth:
                options = {
                    format: 'yyyy-mm',
                    autoclose: true,
                    startView: 'months',
                    minViewMode: 'months',
                    maxViewMode:'years',
                    language: datepickerLang
                }
                pickerId = 'monthPicker'
                break;
            case DateFrameMode.DateFrameSeason:
                options = {
                    format: "yyyy",
                    autoclose: true,
                    minViewMode: "years",
                    maxViewMode: "years",
                    language: datepickerLang
                }
                pickerId = 'seasonPicker'
                this.pickerNotClicked = true;
                break;
            case DateFrameMode.DateFrameYear:
            case DateFrameMode.DateFrameYearSeries:
                options = {
                    format: "yyyy",
                    autoclose: true,
                    minViewMode: "years",
                    maxViewMode: "years",
                    language: datepickerLang,
                    beforeShowYear: (date: Date) => {
                        const year = date.getFullYear().toString();
                        const isValid = this.yearIndex && this.yearIndex[year] !== undefined;
                        return isValid;
                    }
                }
                pickerId = 'yearPicker'
                break;
            case DateFrameMode.ClimFrameMonth:
            case DateFrameMode.ClimFrameSeason:
            case DateFrameMode.ClimFrameYear:
                break;
        }   

        addChild(this.datepickerFrame,this.renderPicker(pickerId))
        this.datepickerEl = document.getElementById(pickerId)
        this.datepicker = $(this.datepickerEl).datepicker(options) as JQuery<HTMLDivElement>;

        if (this.mode == DateFrameMode.DateFrameSeason) {
            this.seasonButton = document.getElementById("seasonButton") as HTMLElement;
            let self = this
            this.season = new CsDropdown("SeasonDD", "Estación", {
                valueSelected(origin, index, value, values) {
                    self.seasonSelected(index, value, values)
                },
            });
            addChild(this.seasonButton, this.season.render());
            this.season.build()
            let periods = this.getPeriods();
            this.season.setValues(periods);
            document.getElementById("SeasonDD").classList.remove("navbar-btn-title");
        }

        // Aviso al pulsar día sin datos: bindeamos mousedown directamente sobre el picker
        // via el evento 'show' del datepicker (cuando el dropdown ya está en el DOM).
        // mousedown se dispara siempre, incluso en días disabled donde bootstrap-datepicker
        // suprime el click.
        if (this.mode === DateFrameMode.DateFrameDate) {
            const noDataMsg = this.parent.getTranslation('no_data_day');
            this.datepicker.on('show', () => {
                const dpInst = (this.datepicker as any).data('datepicker');
                const picker: JQuery = dpInst?.picker;
                if (picker) {
                    picker.off('mouseenter.nodata mouseleave.nodata')
                        .on('mouseenter.nodata', 'td.disabled', () => {
                            this.showDateHint(noDataMsg, 60000); // larga duración, se corta con mouseleave
                        })
                        .on('mouseleave.nodata', 'td.disabled', () => {
                            clearTimeout(this._hintTimeout);
                            if (this.dateHintEl) this.dateHintEl.classList.add('hidden');
                        });
                }
            });
        }

        this.datepicker.on("changeDate", (event:DatepickerEventObject) => {
            if (this.mode == DateFrameMode.DateFrameSeason && this.pickerNotClicked) {
                this.pickerNotClicked = false;
                let index = this.parent.getState().selectedTimeIndex
                this.slider.setValue(index,false,false)
                this.parent.update( true );
                return 0
            }
            let index = this.indexOfDate(event.date);
            if (index >= 0) this.navigateToIndex(index);
            if (this.mode == DateFrameMode.DateFrameSeason && !this.pickerNotClicked) {
                let [, selectedMonth, ] = this.dates[this.parent.getState().selectedTimeIndex].split('-')
                this.setSeason(selectedMonth)
            }
        })

        // Manejar entrada manual de fechas (blur y Enter) que no siempre disparan changeDate
        const inputEl = this.datepickerEl ? this.datepickerEl.querySelector('input') as HTMLInputElement : null;
        if (inputEl) {
            const handleManualInput = () => {
                const parsed = this.parseDateFromInput(inputEl.value);
                if (!parsed) return;
                let index = this.indexOfDate(parsed);
                const wasSnapped = index < 0;
                if (index < 0) index = this.findNearestDateIndex(parsed);
                if (index >= 0) {
                    // Sincronizar el datepicker con la fecha real (por si era una fecha gris)
                    this.datepicker.datepicker('setDate', this.formatDateForDisplay(this.dates[index]));
                    this.navigateToIndex(index);
                    if (wasSnapped) {
                        this.showDateHint(this.parent.getTranslation('nearest_date_hint'));
                    }
                }
            };
            inputEl.addEventListener('blur', handleManualInput);
            inputEl.addEventListener('keydown', (e: KeyboardEvent) => {
                if (e.key === 'Enter') {
                    handleManualInput();
                } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                    e.preventDefault();
                    const cur = this.parent.getState().selectedTimeIndex;
                    const next = e.key === 'ArrowLeft' ? cur - 1 : cur + 1;
                    if (next >= 0 && next < this.dates.length) {
                        this.datepicker.datepicker('setDate', this.formatDateForDisplay(this.dates[next]));
                        this.navigateToIndex(next);
                    }
                }
            });
        }
    }

    public renderPicker(id:string):JSX.Element {
        if (this.mode == DateFrameMode.DateFrameSeason) {
            this.datepickerFrame.classList.remove("col-6")
            this.datepickerFrame.classList.add("col-8")
            return (
                <div id="monthSeasonFrame" className="row">
                    <div id={id} className="col-6 input-group input-group-min date">
                        <input type="text" className="form-control"></input>
                        <span className="input-group-addon input-group-text"><i className="bi bi-calendar4-week"></i></span>
                    </div>
                    <div className='col-6'>
                        <div id="seasonButton" className='mx-auto'></div>
                    </div>
                </div>
            );
        }
        this.datepickerFrame.classList.remove("col-8")
        this.datepickerFrame.classList.add("col-6")
        return (<div id={id} className="input-group date">
                    <input type="text" className="form-control"></input>
                    <span className="input-group-addon input-group-text"><i className="bi bi-calendar4-week"></i></span>
                </div>);
    }

    public render(): JSX.Element {
        let self = this;
        let element =
            (<div id="DateSelectorFrame" className='DateSelectorFrame' onMouseOver={(event: React.MouseEvent) => { mouseOverFrame(self, event) }}>
                <div id="TimeSeriesFrame" className='datePickerGroup'>
                <div className='row gap-2'>
                        <div className="col leftButtons">
                            <button type="button" role="event-btn" className="btn navbar-btn navbar-md-btn" onClick={() => { this.parent.dateEventBack() }} hidden><i className="bi bi-chevron-double-left"/></button>
                            <button type="button" className="btn navbar-btn navbar-md-btn" onClick={() => { self.dateDateBack() }}><i className="bi bi-chevron-left"/></button>
                        </div>
                        <div id="PickerFrame" className="col-6"></div>
                        <div className="col rightButtons">
                            <button type="button" className="btn navbar-btn navbar-md-btn" onClick={() => { self.dateDateForward() }}><i className="bi bi-chevron-right"/></button>
                            <button type="button" role="event-btn" className="btn navbar-btn navbar-md-btn" onClick={() => { this.parent.dateEventForward() }} hidden><i className="bi bi-chevron-double-right"/></button>
                        </div>
                    </div>
                </div>
                <div id="ClimatologyFrame" className='datePickerGroup'>
                    <div className='row'>
                        <div className="col">
                            <button type="button" className="btn navbar-btn" onClick={() => { this.parent.dateDateBack() }}><i className="bi bi-chevron-left"/></button>
                        </div>
                        <div id="climPicker" className="col-6">
                            <p id="climTitle">Marco climatología</p>
                        </div>
                        <div className="col">
                            <button type="button" className="btn navbar-btn" onClick={() => { this.parent.dateDateForward() }}><i className="bi bi-chevron-right"/></button>
                        </div>
                    </div>
                </div>
                <div id="sliderFrame">
                    <input id="datesSlider" data-slider-id='ex1Slider' type="text" data-slider-step="1"/>
                </div>
                <div id="date-hint" className="date-hint hidden"></div>
            </div>);
        return element;
    }

    public build() {
        this.var=this.parent.getState().varId;
        this.container = document.getElementById("DateSelectorFrame") as HTMLDivElement
        this.datepickerFrame  = document.getElementById("PickerFrame")
        this.timeSeriesFrame = document.getElementById("TimeSeriesFrame") as HTMLElement;
        this.climatologyFrame = document.getElementById("ClimatologyFrame") as HTMLElement;
        this.climTitle = document.getElementById("climTitle") as HTMLElement;
        this.sliderFrame = document.getElementById("sliderFrame") as HTMLElement;
        this.dateHintEl = document.getElementById("date-hint") as HTMLElement;
        this.periods = [1,4,12]

        // Configurar locale del datepicker ahora que parent está completamente inicializado
        this.configureDatepickerLocale();

        let self = this
        this.updateMode();
        this.updatePicker();
        this.setValidDates(this.parent.getState().times, true);
        
        const endDate = this.dates.length - 1;
        this.slider=new Slider(document.getElementById("datesSlider"),{
            natural_arrow_keys: true,
            min: 0,
            max: endDate,
            value: this.parent.getState().selectedTimeIndex
        })
        // @ts-ignore
        this.slider._setText = function (element: any, text: any) {}
        this.container.getElementsByClassName("tooltip-inner")[0].textContent=this.formatSliderTooltip(this.dates[endDate])
        this.slider.on('slideStop',(val:number)=>{
            if(val==this.parent.getState().selectedTimeIndex)return;
            this.parent.getState().selectedTimeIndex=val;
            // updateDatepicker() formatea según this.mode (p.ej. como Date nativo
            // para Year/YearSeries, cuyo picker usa format:"yyyy") — un string
            // "dd/mm/yyyy" no encaja ahí y bootstrap-datepicker lo descarta,
            // dejando el campo en blanco hasta navegar con las flechas.
            this.updateDatepicker()
            if (this.mode == DateFrameMode.DateFrameSeason) {
                let season = this.getSeason(this.dates[val])
            }
            this.parent.update(true);
        })
        this.slider.on('slide',(val)=>{
            this.container.getElementsByClassName("tooltip-inner")[0].textContent=this.formatSliderTooltip(this.dates[val])
        })
        this.slider.on('slideStop',(val)=>{
            this.container.getElementsByClassName("tooltip-inner")[0].textContent=this.formatSliderTooltip(this.dates[val])
        })
    }

    public minimize(): void {
        this.container.classList.add("small");
    }

    public showFrame(): void {
        this.container.classList.remove("small");
    }

    public update(): void {
        let varChanged: boolean = false
        if(this.parent.getState().varId!=this.var){
            varChanged = true
            this.updateMode();
            this.updatePicker();
            this.setValidDates(this.parent.getState().times, varChanged);
            const endDate = this.dates.length - 1; 
            
            this.slider.setAttribute("max",endDate)
            this.slider.setValue(this.parent.getState().selectedTimeIndex);
            this.var=this.parent.getState().varId;
            return
        }
        this.setValidDates(this.parent.getState().times, varChanged);
        this.slider.setValue(this.parent.getState().selectedTimeIndex,false,false);
        if (this.parent.getState().climatology) {
            this.updateMode();
        }
    }

    protected updateMode(){
        // let time = this.getTime(this.parent.getState().times)
        let timeSpan = this.getTimeSpan()
        let state = this.parent.getState();
        
        // Handle single date strings specially
        /* if (typeof this.parent.getState().times === 'string') {
            this.timeSeriesFrame.hidden = false;
            this.climatologyFrame.hidden = true;
            this.sliderFrame.hidden = true;
            this.mode = DateFrameMode.DateFrameYear;
            return;
        } */
        
            if (!this.parent.getState().climatology) {
            const isScenarioAnnual = state.tpSupport === 'Escenarios futuros' && state.varName === 'Índice de aridez anual';

            if (isScenarioAnnual) {
                this.timeSeriesFrame.hidden = true;
                this.climatologyFrame.hidden = true;
                this.sliderFrame.hidden = true;
                this.mode = DateFrameMode.DateFrameDisabled;
            } else {
                this.timeSeriesFrame.hidden = false;
                this.climatologyFrame.hidden = true;
                this.sliderFrame.hidden = false;
                
                switch (timeSpan) {
                    case CsTimeSpan.YearSeries:
                        this.mode = DateFrameMode.DateFrameYearSeries;
                        break;
                    case CsTimeSpan.Year:
                        this.mode = DateFrameMode.DateFrameYear;
                        this.sliderFrame.hidden = true;
                        break;
                    case CsTimeSpan.Season:
                        this.mode = DateFrameMode.DateFrameSeason;
                        break;
                    case CsTimeSpan.Month:
                        this.mode = DateFrameMode.DateFrameMonth;
                        break;
                    case CsTimeSpan.Day:
                        this.mode = DateFrameMode.DateFrameDay;
                        break;
                    default: // CsTimeSpan.Date (0)
                        this.mode = DateFrameMode.DateFrameDate;
                        break;
                }
            this.setSliderTooltipHidden(false);
            }
        } else {
            this.timeSeriesFrame.hidden = true;

            switch (timeSpan) {
                case CsTimeSpan.Year:
                    this.mode = DateFrameMode.ClimFrameYear;
                    this.sliderFrame.hidden = true;
                    this.climatologyFrame.hidden = true;
                    break;
                case CsTimeSpan.Day:
                    this.mode = DateFrameMode.ClimFrameDay;
                    let periodDay = this.getPeriods();
                    this.climTitle.innerHTML = periodDay[this.parent.getState().selectedTimeIndex];
                    this.sliderFrame.hidden = false;
                    this.climatologyFrame.hidden = false;
                    break;
                default: // CsTimeSpan.Season (3) or CsTimeSpan.Month (2)
                    this.mode = timeSpan == 3? DateFrameMode.ClimFrameSeason:DateFrameMode.ClimFrameMonth;
                    let period = this.getPeriods();
                    this.climTitle.innerHTML = period[this.parent.getState().selectedTimeIndex];
                    this.sliderFrame.hidden = false;
                    this.climatologyFrame.hidden = false;
                    break;
            }
            // En modo climatología el slider muestra fechas ficticias del NC (ej. "04/05/2026").
            // Ocultar el tooltip del slider para todos los visores.
            this.setSliderTooltipHidden(true);
        }
    }

    private setSliderTooltipHidden(hidden: boolean): void {
        const styleId = 'anemui-clim-tooltip-hide';
        if (hidden) {
            if (!document.getElementById(styleId)) {
                const style = document.createElement('style');
                style.id = styleId;
                style.textContent = '#sliderFrame div.tooltip { display: none !important; }';
                document.head.appendChild(style);
            }
        } else {
            document.getElementById(styleId)?.remove();
        }
    }

    public showAdvanceButtons(visible:boolean=true){
        if (!this.container) return;
        this.container.querySelectorAll("[role=event-btn]").forEach((value:HTMLButtonElement)=>value.hidden=!visible);
    }

    public setMode(_mode:DateFrameMode):void{
        this.mode=_mode;
        this.updateMode();
    }

    public getMode():DateFrameMode{
        return this.mode;
    }

    public getPeriods(): string[] {
        const timeSpan = this.getTimeSpan()
        if (timeSpan == CsTimeSpan.Season) {
            // Para estaciones, devolver los valores del objeto season
            const season = this.parent.getTranslation('season');
            return Object.values(season);
        } else {
            // Para meses, devolver directamente el array de meses
            const months = this.parent.getTranslation('months');
            return Array.isArray(months) ? months : Object.values(months);
        }
    }

    public getTime (time:string[]): number  {
        if(typeof this.parent.getState().times === 'string') return 1
        if (time.length<=12) return time.length
        const result = time.reduce((acc, curr) => {
            const year = curr.split('-')[0];
            if (!acc.includes(year)) {
              acc.push(year);
            }
            return acc;
        }, []);
        return time.length / result.length;
    }

    public getTimeSpan (): number {
        return this.parent.getState().timeSpan
    }
}