import { ErrorCode } from '@bui-help/shared-types';
import { HttpStatus, Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { AppException } from '../common/exceptions/app.exception';
import { AppConfigService } from '../config/app-config.service';

export interface ConversionResolution {
  quoteToAccountRate: string;
  accountToUsdRate: string;
  rateUsed: string;
  source: string;
  timestamp: string;
}

@Injectable()
export class CurrencyConversionService {
  constructor(private readonly config: AppConfigService) {}

  public resolveOrThrow(params: {
    profitCurrency: string;
    accountCurrency: 'USD' | 'USC';
    accountCurrencyConfirmed: boolean;
    conversionRateToAccount?: string;
    conversionRateSource?: string;
  }): ConversionResolution {
    if (!params.accountCurrencyConfirmed) {
      throw new AppException(
        ErrorCode.RISK_CONVERSION_REQUIRED,
        'Explicit accountCurrencyConfirmed=true is required before calculating USD/USC risk.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const profit = params.profitCurrency.trim().toUpperCase();
    const account = params.accountCurrency;
    const usdToUsc = new Decimal(this.config.riskUsdToUscRate);
    const now = new Date().toISOString();

    if (profit === account) {
      return {
        quoteToAccountRate: '1',
        accountToUsdRate: account === 'USC' ? new Decimal(1).div(usdToUsc).toString() : '1',
        rateUsed: '1',
        source: account === 'USC' ? 'IDENTITY_WITH_CONFIRMED_USD_USC_PEG' : 'IDENTITY',
        timestamp: now,
      };
    }

    if (profit === 'USD' && account === 'USC') {
      return {
        quoteToAccountRate: usdToUsc.toString(),
        accountToUsdRate: new Decimal(1).div(usdToUsc).toString(),
        rateUsed: usdToUsc.toString(),
        source: 'CONFIRMED_USD_USC_PEG (1 USD = 100 USC)',
        timestamp: now,
      };
    }

    if (profit === 'USC' && account === 'USD') {
      const rate = new Decimal(1).div(usdToUsc).toString();
      return {
        quoteToAccountRate: rate,
        accountToUsdRate: '1',
        rateUsed: rate,
        source: 'CONFIRMED_USC_USD_PEG (100 USC = 1 USD)',
        timestamp: now,
      };
    }

    if (!params.conversionRateToAccount) {
      throw new AppException(
        ErrorCode.RISK_CONVERSION_REQUIRED,
        `Currency conversion rate from '${profit}' to '${account}' is required and not available from the active provider.`,
        HttpStatus.UNPROCESSABLE_ENTITY,
        { profitCurrency: profit, accountCurrency: account },
      );
    }

    const supplied = new Decimal(params.conversionRateToAccount);
    if (!supplied.isFinite() || supplied.lte(0)) {
      throw new AppException(
        ErrorCode.RISK_INVALID_INPUT,
        'conversionRateToAccount must be a finite strictly positive number.',
        HttpStatus.BAD_REQUEST,
      );
    }

    return {
      quoteToAccountRate: supplied.toString(),
      accountToUsdRate: account === 'USC' ? new Decimal(1).div(usdToUsc).toString() : '1',
      rateUsed: supplied.toString(),
      source: params.conversionRateSource?.trim() || 'USER_SUPPLIED_CONVERSION_RATE',
      timestamp: now,
    };
  }
}
