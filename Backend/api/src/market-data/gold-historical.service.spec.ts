import { ConfigService } from '@nestjs/config';
import { AppConfigService } from '../config/app-config.service';
import { GoldHistoricalService, parseGoldHistoricalCsv } from './gold-historical.service';

describe('GoldHistoricalService', () => {
  it('parses monthly CSV rows accurately, tags annual repeats <= 1959, and rejects invalid rows', () => {
    const csv = [
      'Date,Price',
      '1833-01,18.930',
      '1959-12,35.000',
      '1960-01,35.270',
      'bad-date,100.00',
      '2026-11,-5',
      '2026-11,3821.000',
    ].join('\n');

    const points = parseGoldHistoricalCsv(csv);
    expect(points).toHaveLength(4);
    expect(points[0]).toEqual({
      date: '1833-01',
      price: '18.930',
      isAnnualRepeat: true,
      source: 'Timothy Green Historical Gold Price Table',
    });
    expect(points[1].isAnnualRepeat).toBe(true);
    expect(points[2]).toEqual({
      date: '1960-01',
      price: '35.270',
      isAnnualRepeat: false,
      source: 'World Bank Commodity Markets',
    });
    expect(points[3]).toEqual({
      date: '2026-11',
      price: '3821.000',
      isAnnualRepeat: false,
      source: 'World Bank Commodity Markets',
    });
  });

  it('rejects malformed CSV headers and invalid query ranges', async () => {
    expect(() => parseGoldHistoricalCsv('Foo,Bar\n2020-01,1500')).toThrow();

    const cfg = new AppConfigService(
      new ConfigService({ NODE_ENV: 'test', MARKET_STORE_DRIVER: 'memory' }),
    );
    const svc = new GoldHistoricalService(cfg);
    await expect(svc.getHistorical({ from: '2020/01' })).rejects.toThrow();
    await expect(svc.getHistorical({ from: '2025-01', to: '2024-01' })).rejects.toThrow();

    const empty = await svc.getHistorical({});
    expect(empty.symbol).toBe('XAUUSD');
    expect(empty.storage).toBe('memory');
    expect(empty.points).toEqual([]);
  });
});
