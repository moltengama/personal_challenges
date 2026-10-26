/** Límites de negocio del servicio de pagos (importes en carrats, siempre enteros). */

/** Abono único al crear la cartera. */
export const SIGNUP_GRANT = 1000;

/** Cuota mínima y máxima aceptadas, x100 (101 = x1.01, 10000 = x100.00). */
export const MIN_ODDS_X100 = 101;
export const MAX_ODDS_X100 = 10_000;

/** Límites por recarga. */
export const MIN_TOPUP = 10;
export const MAX_TOPUP = 1_000_000;

/** Saldo máximo de una cartera de usuario: evita desbordes y acumulaciones absurdas. */
export const MAX_BALANCE = 1_000_000_000_000;

export const MAX_CARDS_PER_USER = 10;

/** Movimientos que devuelve `GET /v1/wallets/:userId`. */
export const WALLET_HISTORY_LIMIT = 50;

/** Apuestas que devuelve `GET /v1/bets`. */
export const BETS_LIST_LIMIT = 200;

/** La autorización simulada rechaza las tarjetas cuyos últimos 4 dígitos son estos. */
export const DECLINED_LAST4 = "0002";

/** Cuenta única de la casa (sembrada en la migración). */
export const HOUSE_ACCOUNT_ID = "00000000-0000-4000-8000-000000000001";
