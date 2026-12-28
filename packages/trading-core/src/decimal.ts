import Decimal from 'decimal.js';

export function toDecimal(value: number | string | Decimal): Decimal {
  if (value instanceof Decimal) {
    return value;
  }
  return new Decimal(value);
}

export function roundPrice(value: number | string | Decimal, digits: number): Decimal {
  return toDecimal(value).toDecimalPlaces(digits, Decimal.ROUND_HALF_UP);
}

export function toPriceNumber(value: Decimal, digits: number): number {
  return Number(roundPrice(value, digits).toFixed(digits));
}

export function computeSpread(bid: Decimal, ask: Decimal, digits: number): Decimal {
  return roundPrice(ask.minus(bid), digits);
}

export function computeSpreadPoints(bid: Decimal, ask: Decimal, point: Decimal): Decimal {
  if (point.lte(0)) {
    throw new Error('Symbol point size must be positive.');
  }
  return ask.minus(bid).div(point).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function formatDecimalString(value: Decimal, digits: number): string {
  return roundPrice(value, digits).toFixed(digits);
}
