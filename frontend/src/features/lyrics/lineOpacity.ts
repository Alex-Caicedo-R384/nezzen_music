/** Opacidad de las líneas de Cine según su distancia a la activa. La legibilidad manda:
 *  ninguna baja de 0,55, también con portadas muy claras u oscuras. */
export const CINEMA_LINE_OPACITY = [1, 0.72, 0.62, 0.55] as const
export const CINEMA_LINE_OPACITY_IDLE = 0.7
/** Altura (0–1) de la región donde se ancla la línea activa en Cine: por encima del
 *  centro, para dejar a la vista más líneas por venir que ya cantadas. */
export const CINEMA_ACTIVE_ANCHOR = 0.4
