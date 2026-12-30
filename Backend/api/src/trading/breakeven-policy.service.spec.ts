import { PositionSide } from '@bui-help/shared-types';
import { PositionSnapshotRecord } from '../accounts/broker-account-repository.interface';
import { SymbolsService } from '../symbols/symbols.service';
import { BreakevenPolicyService } from './breakeven-policy.service';
import { TradeValidationService } from './trade-validation.service';

describe('BreakevenPolicyService', () => {
  const symbolsStub = {
    getSymbolOrThrow: async () => ({
      canonicalSymbol: 'XAUUSD',
      digits: 2,
      point: '0.01',
      tickSize: '0.01',
      stopsLevelPoints: 30,
      freezeLevelPoints: 10,
      defaultSpreadPoints: '30',
    }),
  } as unknown as SymbolsService;

  const service = new BreakevenPolicyService(symbolsStub, new TradeValidationService());

  const makePos = (overrides: Partial<PositionSnapshotRecord>): PositionSnapshotRecord => ({
    positionTicket: '9000010001',
    symbol: 'XAUUSD',
    side: PositionSide.BUY,
    volume: '0.10',
    openPrice: '3625.00',
    currentPrice: '3636.00',
    stopLoss: null,
    takeProfit: null,
    swap: '0.00',
    commission: '0.00',
    profit: '110.00',
    magicNumber: null,
    comment: null,
    isOpen: true,
    openedAt: new Date(),
    closedAt: null,
    closePrice: null,
    exitReason: null,
    capturedAt: new Date(),
    ...overrides,
  });

  it('classifies MOVE_TO_BREAKEVEN, ALREADY_PROTECTED, TRIGGER_NOT_REACHED, and NOT_IN_PROFIT accurately', async () => {
    const res = await service.evaluate({
      accountId: 'acc-1',
      isSimulated: true,
      bidHint: 3636.0,
      askHint: 3636.3,
      positions: [
        makePos({ positionTicket: '1', openPrice: '3625.00', stopLoss: null }), // +1100 pts -> MOVE
        makePos({ positionTicket: '2', openPrice: '3625.00', stopLoss: '3626.00' }), // already >= 3625.10 -> ALREADY_PROTECTED
        makePos({ positionTicket: '3', openPrice: '3634.50', stopLoss: null }), // +150 pts < 500 -> TRIGGER_NOT_REACHED
        makePos({ positionTicket: '4', openPrice: '3640.00', stopLoss: null }), // losing -> NOT_IN_PROFIT
      ],
      policy: {
        triggerMode: 'PROFIT_POINTS',
        triggerPoints: 500,
        offsetPoints: 10,
        onlyImproveStopLoss: true,
      },
    });

    expect(res.autonomousExecutionEnabled).toBe(false);
    expect(res.eligibleTickets).toEqual(['1']);
    expect(res.items.find((i) => i.positionTicket === '1')?.decision).toBe('MOVE_TO_BREAKEVEN');
    expect(res.items.find((i) => i.positionTicket === '1')?.proposedStopLoss).toBe('3625.10');
    expect(res.items.find((i) => i.positionTicket === '2')?.decision).toBe('ALREADY_PROTECTED');
    expect(res.items.find((i) => i.positionTicket === '3')?.decision).toBe('TRIGGER_NOT_REACHED');
    expect(res.items.find((i) => i.positionTicket === '4')?.decision).toBe('NOT_IN_PROFIT');
  });

  it('supports TP1_PRICE trigger mode for SELL positions', async () => {
    const res = await service.evaluate({
      accountId: 'acc-1',
      isSimulated: true,
      bidHint: 3635.0,
      askHint: 3635.3,
      positions: [
        makePos({ positionTicket: '10', side: PositionSide.SELL, openPrice: '3645.00', stopLoss: null }),
      ],
      policy: {
        triggerMode: 'TP1_PRICE',
        tp1Price: 3636.0,
        offsetPoints: 20,
        onlyImproveStopLoss: true,
      },
    });
    expect(res.eligibleTickets).toEqual(['10']);
    expect(res.items[0].proposedStopLoss).toBe('3644.80');
  });
});
