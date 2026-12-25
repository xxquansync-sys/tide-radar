create index if not exists strategy_trades_symbol_status_opened_idx on public.strategy_trades(symbol,status,opened_at desc);
create index if not exists strategy_alerts_symbol_time_idx on public.strategy_alerts(symbol,occurred_at desc);
create index if not exists strategy_signals_symbol_time_idx on public.strategy_signals(symbol,signal_at desc);
