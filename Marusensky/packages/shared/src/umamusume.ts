/** Datos semilla de ambientación. Las estadísticas son ficticias y solo sirven para la simulación. */
export interface UmaProfile {
  slug: string;
  name: string;
  speed: number;
  stamina: number;
  power: number;
  guts: number;
  wisdom: number;
  blurb: string;
}

export const UMA_ROSTER: readonly UmaProfile[] = [
  { slug: "oguri-cap", name: "Oguri Cap", speed: 92, stamina: 88, power: 95, guts: 90, wisdom: 70, blurb: "La Monstruo de Kasamatsu. Come por tres y corre por cuatro." },
  { slug: "special-week", name: "Special Week", speed: 85, stamina: 84, power: 80, guts: 86, wisdom: 72, blurb: "Una chica del campo que sueña con ser la número uno de Japón." },
  { slug: "silence-suzuka", name: "Silence Suzuka", speed: 94, stamina: 70, power: 78, guts: 74, wisdom: 68, blurb: "Una velocista que huye en cabeza desde el primer metro." },
  { slug: "tokai-teio", name: "Tokai Teio", speed: 89, stamina: 80, power: 82, guts: 83, wisdom: 76, blurb: "La Emperatriz. Su salto es tan ligero como su sonrisa." },
  { slug: "maruzensky", name: "Maruzensky", speed: 90, stamina: 76, power: 79, guts: 77, wisdom: 74, blurb: "Pionera del estilo de las chicas veloces." },
  { slug: "gold-ship", name: "Gold Ship", speed: 84, stamina: 90, power: 85, guts: 80, wisdom: 40, blurb: "Impredecible: gana por la mínima o se queda en la salida." },
  { slug: "rice-shower", name: "Rice Shower", speed: 78, stamina: 92, power: 76, guts: 91, wisdom: 66, blurb: "Una estratega silenciosa de las pruebas de fondo." },
  { slug: "mejiro-mcqueen", name: "Mejiro McQueen", speed: 83, stamina: 91, power: 79, guts: 82, wisdom: 85, blurb: "Una dama de familia noble, regular y elegante." },
];

export interface RaceSeed {
  slug: string;
  name: string;
  distanceM: number;
  surface: "turf" | "dirt";
  venue: string;
}

export const RACE_SEEDS: readonly RaceSeed[] = [
  { slug: "arima-kinen", name: "Arima Kinen", distanceM: 2500, surface: "turf", venue: "Nakayama" },
  { slug: "tenno-sho-autumn", name: "Tenno Sho (Otoño)", distanceM: 2000, surface: "turf", venue: "Tokyo" },
  { slug: "japan-cup", name: "Japan Cup", distanceM: 2400, surface: "turf", venue: "Tokyo" },
  { slug: "february-stakes", name: "February Stakes", distanceM: 1600, surface: "dirt", venue: "Tokyo" },
];
