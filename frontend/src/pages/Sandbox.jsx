import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  ArrowRight,
  CheckCircle2,
  Flame,
  Loader2,
  Lock,
  Minus,
  Plus,
  RotateCcw,
  ShoppingBag,
  Sparkles,
  Zap,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import {
  fetchSandboxStatus,
  injectFault,
  placeSimulatedOrder,
  resetSandboxFaults,
} from '../services/sandboxApi';
import { triggerTelemetryIngest } from '../services/incidentApi';
import { extractApiError } from '../services/api';
import { FAULT_SCENARIOS, STORE_PRODUCTS } from '../utils/constants';
import { formatCurrency, formatDurationMs, formatTimeShort } from '../utils/formatters';
import TraceIdBadge from '../components/common/TraceIdBadge';

function ProductArtwork({ variant }) {
  if (variant === 'mug') {
    return (
      <svg viewBox="0 0 180 120" className="h-full w-full" fill="none">
        <rect width="180" height="120" fill="#E9E2D7" />
        <ellipse cx="90" cy="96" rx="44" ry="8" fill="#D2C7B8" />
        <path d="M56 36H118V82C118 90 108 96 87 96C66 96 56 90 56 82V36Z" fill="#F5F1EB" stroke="#B6A896" strokeWidth="2" />
        <path d="M56 76H118V82C118 90 108 96 87 96C66 96 56 90 56 82V76Z" fill="#9E734E" opacity="0.85" />
        <path d="M118 46C132 46 136 56 136 63C136 71 130 78 118 78" stroke="#D5C8B8" strokeWidth="6" strokeLinecap="round" />
        <ellipse cx="87" cy="36" rx="31" ry="6" fill="#DDD3C5" stroke="#B6A896" strokeWidth="1.5" />
      </svg>
    );
  }
  if (variant === 'tray') {
    return (
      <svg viewBox="0 0 180 120" className="h-full w-full" fill="none">
        <rect width="180" height="120" fill="#EAE5DC" />
        <polygon points="30,68 115,34 155,58 72,96" fill="#CFC6B8" stroke="#A89E8E" strokeWidth="2" />
        <polygon points="30,68 72,96 72,104 30,76" fill="#B5AC9D" />
        <polygon points="72,96 155,58 155,66 72,104" fill="#A39A8B" />
        <circle cx="72" cy="68" r="10" fill="#B49A62" opacity="0.9" />
        <path d="M92 66C106 58 118 54 130 48" stroke="#5E7358" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    );
  }
  if (variant === 'board') {
    return (
      <svg viewBox="0 0 180 120" className="h-full w-full" fill="none">
        <rect width="180" height="120" fill="#E8E3DB" />
        <rect x="34" y="42" width="112" height="50" rx="10" transform="rotate(-6 90 67)" fill="#8B5A3C" stroke="#6B4229" strokeWidth="2" />
        <circle cx="130" cy="60" r="4.5" fill="#E8E3DB" />
        <path d="M58 58C72 52 86 56 98 52" stroke="#556B4E" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 180 120" className="h-full w-full" fill="none">
      <rect width="180" height="120" fill="#E5E1D9" />
      <ellipse cx="90" cy="98" rx="34" ry="7" fill="#CBC2B4" />
      <path d="M68 32H112L118 86C118 93 106 98 90 98C74 98 62 93 62 86L68 32Z" fill="#7D7469" stroke="#5F574E" strokeWidth="2" />
      <path d="M112 40C128 40 132 56 128 72C125 80 118 82 115 82" stroke="#7D7469" strokeWidth="5" strokeLinecap="round" />
      <ellipse cx="90" cy="32" rx="22" ry="5" fill="#9A9185" />
    </svg>
  );
}

function detectActiveFaultBadges(services = {}) {
  const active = [];
  const pay = services.payment?.config || {};
  const inv = services.inventory?.config || {};
  const ord = services.order?.config || {};

  if (Number(pay['payment.db.pool_max'] ?? 20) <= 2) {
    active.push({ service: 'payment-service', label: `payment.db.pool_max=${pay['payment.db.pool_max']}` });
  }
  if (Number(pay['payment.gateway.latency_ms'] || 0) > 0) {
    active.push({ service: 'payment-service', label: `payment.gateway.latency_ms=${pay['payment.gateway.latency_ms']}ms` });
  }
  if (inv['inventory.ledger.schema'] === 'v2') {
    active.push({ service: 'inventory-service', label: 'inventory.ledger.schema=v2' });
  }
  if (inv['inventory.accepting_traffic'] === false) {
    active.push({ service: 'inventory-service', label: 'inventory.accepting_traffic=false' });
  }
  if (ord.enable_promo_banner === true) {
    active.push({ service: 'order-service', label: 'decoy: enable_promo_banner=true' });
  }
  return active;
}

export default function Sandbox() {
  const navigate = useNavigate();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  // Storefront Cart State
  const [cart, setCart] = useState([
    { ...STORE_PRODUCTS[0], qty: 2 },
    { ...STORE_PRODUCTS[1], qty: 1 },
  ]);
  const [placingOrder, setPlacingOrder] = useState(false);
  const [burstRunning, setBurstRunning] = useState(false);
  const [recentOrders, setRecentOrders] = useState([]);

  // Chaos & Fault Injection State
  const [selectedFault, setSelectedFault] = useState('fault1');
  const [includeDecoy, setIncludeDecoy] = useState(false);
  const [sandboxServices, setSandboxServices] = useState({});
  const [injecting, setInjecting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [feedbackBanner, setFeedbackBanner] = useState(null);

  const loadSandboxState = useCallback(async () => {
    try {
      const res = await fetchSandboxStatus();
      if (res?.data) {
        setSandboxServices(res.data.services || {});
        if (Array.isArray(res.data.recentOrders) && recentOrders.length === 0) {
          setRecentOrders(res.data.recentOrders);
        }
      }
    } catch {
      // handled silently
    }
  }, [recentOrders.length]);

  useEffect(() => {
    loadSandboxState();
  }, [loadSandboxState]);

  const activeFaultBadges = detectActiveFaultBadges(sandboxServices);
  const totalItems = cart.reduce((sum, item) => sum + item.qty, 0);
  const subtotal = cart.reduce((sum, item) => sum + item.price * item.qty, 0);

  const addToCart = (product) => {
    setCart((prev) => {
      const existing = prev.find((i) => i.id === product.id);
      if (existing) {
        return prev.map((i) => (i.id === product.id ? { ...i, qty: i.qty + 1 } : i));
      }
      return [...prev, { ...product, qty: 1 }];
    });
  };

  const updateQty = (productId, delta) => {
    setCart((prev) =>
      prev
        .map((item) => (item.id === productId ? { ...item, qty: item.qty + delta } : item))
        .filter((item) => item.qty > 0)
    );
  };

  const handlePlaceOrder = async () => {
    if (cart.length === 0) return;
    setPlacingOrder(true);
    try {
      const leadItem = cart[0];
      const res = await placeSimulatedOrder({
        sku: leadItem.sku,
        qty: totalItems,
        amount: subtotal,
        items: cart.map((c) => ({ productId: c.id, name: c.name, qty: c.qty, price: c.price })),
      });
      if (res?.data) {
        setRecentOrders((prev) => [res.data, ...prev].slice(0, 12));
      }
    } finally {
      setPlacingOrder(false);
    }
  };

  const handleTrafficBurst = async () => {
    const leadItem = cart[0] || STORE_PRODUCTS[0];
    const burstItems =
      cart.length > 0
        ? cart.map((c) => ({ productId: c.id, name: c.name, qty: c.qty, price: c.price }))
        : [{ productId: leadItem.id, name: leadItem.name, qty: 1, price: 34 }];

    setBurstRunning(true);
    try {
      const results = [];
      for (let i = 0; i < 6; i += 1) {
        const res = await placeSimulatedOrder({
          sku: leadItem.sku,
          qty: totalItems || 1,
          amount: subtotal || 34,
          items: burstItems,
        });
        if (res?.data) results.push(res.data);
      }
      setRecentOrders((prev) => [...results.reverse(), ...prev].slice(0, 12));

      // Trigger backend telemetry ingest + clustering pass immediately
      const ingestRes = await triggerTelemetryIngest();
      const clusterId = ingestRes?.data?.cluster;
      setFeedbackBanner({
        tone: 'info',
        text:
          clusterId && clusterId !== 'none'
            ? `Sent 6 checkouts and clustered into incident ${clusterId}!`
            : 'Sent 6 simulated checkouts across order → inventory → payment and polled telemetry.',
      });
    } catch (err) {
      setFeedbackBanner({
        tone: 'danger',
        text: extractApiError(err),
      });
    } finally {
      setBurstRunning(false);
    }
  };

  const handleInjectFault = async () => {
    setInjecting(true);
    try {
      const res = await injectFault({ fault: selectedFault, includeDecoy });
      await loadSandboxState();
      setFeedbackBanner({
        tone: 'danger',
        text: `${res?.data?.title || `Injected ${selectedFault}`}${
          includeDecoy ? ' + decoy flag enable_promo_banner' : ''
        }. Send traffic to trigger incident clustering.`,
      });
    } catch (err) {
      setFeedbackBanner({
        tone: 'danger',
        text: extractApiError(err),
      });
    } finally {
      setInjecting(false);
    }
  };

  const handleResetSandbox = async () => {
    setResetting(true);
    try {
      await resetSandboxFaults();
      await loadSandboxState();
      setFeedbackBanner({
        tone: 'success',
        text: 'POST /api/sandbox/reset succeeded — all microservice configs restored to healthy defaults.',
      });
    } catch (err) {
      setFeedbackBanner({
        tone: 'danger',
        text: extractApiError(err),
      });
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="min-h-full bg-[#0F172A]">
      <div className="grid min-h-full grid-cols-1 xl:grid-cols-12">
        {/* SECTION A — Mini Shopping Interface (Harbor & Pine warm cream storefront) */}
        <div className="bg-[#F7F5F0] text-[#24201C] xl:col-span-8">
          <div className="border-b border-[#E5DFD5] px-6 py-4 sm:px-8">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-8">
                <div>
                  <span className="font-editorial text-lg font-semibold tracking-[0.12em] text-[#24201C]">
                    HARBOR &amp; PINE
                  </span>
                  <span className="ml-2.5 rounded-full border border-[#D8CFC2] bg-[#EFEAE1] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#6E665E]">
                    TraceGuard Demo Store
                  </span>
                </div>
                <div className="hidden items-center gap-6 text-xs font-medium text-[#6E665E] sm:flex">
                  <span className="text-[#24201C] underline underline-offset-4">Shop</span>
                  <span>Journal</span>
                  <span>About</span>
                </div>
              </div>

              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#24201C]">
                <ShoppingBag className="h-4 w-4 text-[#B85D3B]" />
                <span>Cart ({totalItems})</span>
              </div>
            </div>
          </div>

          <div className="p-6 sm:p-8">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
              {/* Product Catalog */}
              <div className="lg:col-span-7 space-y-6">
                <div>
                  <h1 className="font-editorial text-3xl font-medium leading-tight tracking-tight text-[#24201C] sm:text-4xl">
                    Everyday objects,
                    <br />
                    made slowly.
                  </h1>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {STORE_PRODUCTS.map((product) => (
                    <div
                      key={product.id}
                      className="overflow-hidden rounded-xl border border-[#E5DFD5] bg-[#FCFBF8] p-2.5 shadow-sm transition hover:shadow-md"
                    >
                      <div className="aspect-[3/2] overflow-hidden rounded-lg border border-[#ECE6DC]">
                        <ProductArtwork variant={product.variant} />
                      </div>
                      <div className="mt-2.5 flex items-baseline justify-between gap-2 px-1">
                        <div>
                          <div className="font-editorial text-sm font-medium text-[#24201C]">
                            {product.name}
                          </div>
                          <div className="text-[11px] text-[#7D756C]">{product.subtitle}</div>
                        </div>
                        <div className="text-sm font-semibold text-[#24201C]">
                          {formatCurrency(product.price)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => addToCart(product)}
                        className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#DDD4C7] bg-[#F7F5F0] py-1.5 text-xs font-semibold text-[#24201C] transition hover:bg-[#EFEAE1]"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add to Cart
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Right Cart Panel */}
              <div className="lg:col-span-5">
                <div className="rounded-xl border border-[#E5DFD5] bg-[#FCFBF8] p-5 shadow-sm">
                  <h2 className="font-editorial text-xl font-medium text-[#24201C]">Your cart</h2>

                  {cart.length === 0 ? (
                    <p className="mt-4 text-xs text-[#6E665E]">
                      Your cart is empty. Add items from the catalog to simulate a checkout trace.
                    </p>
                  ) : (
                    <div className="mt-4 divide-y divide-[#ECE6DC]">
                      {cart.map((item) => (
                        <div key={item.id} className="flex items-center justify-between gap-3 py-3">
                          <div className="flex items-center gap-3">
                            <div className="h-12 w-12 overflow-hidden rounded-md border border-[#E5DFD5]">
                              <ProductArtwork variant={item.variant} />
                            </div>
                            <div>
                              <div className="font-editorial text-sm font-medium text-[#24201C]">
                                {item.name}
                              </div>
                              <div className="mt-1 flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => updateQty(item.id, -1)}
                                  className="rounded border border-[#DDD4C7] p-0.5 text-[#6E665E] hover:bg-[#EFEAE1]"
                                  aria-label={`Decrease ${item.name}`}
                                >
                                  <Minus className="h-3 w-3" />
                                </button>
                                <span className="px-1 text-xs font-medium text-[#6E665E]">
                                  Qty {item.qty}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => updateQty(item.id, 1)}
                                  className="rounded border border-[#DDD4C7] p-0.5 text-[#6E665E] hover:bg-[#EFEAE1]"
                                  aria-label={`Increase ${item.name}`}
                                >
                                  <Plus className="h-3 w-3" />
                                </button>
                              </div>
                            </div>
                          </div>
                          <div className="text-sm font-semibold text-[#24201C]">
                            {formatCurrency(item.price * item.qty)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="mt-4 border-t border-[#ECE6DC] pt-4 space-y-1.5">
                    <div className="flex items-center justify-between text-sm font-semibold text-[#24201C]">
                      <span>Subtotal</span>
                      <span>{formatCurrency(subtotal)}</span>
                    </div>
                    <p className="text-[11px] text-[#7D756C]">
                      POST /checkout on order-service (:4001) → inventory (:4003) → payment (:4002)
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={placingOrder || cart.length === 0}
                    onClick={handlePlaceOrder}
                    className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg bg-[#B85D3B] px-4 py-3 text-xs font-semibold tracking-wide text-white shadow-sm transition hover:bg-[#9E4C2E] disabled:opacity-50"
                  >
                    {placingOrder ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Processing Simulated Order...
                      </>
                    ) : (
                      'Place Simulated Order'
                    )}
                  </button>

                  <div className="mt-3 flex items-center justify-center gap-1.5 text-[11px] text-[#7D756C]">
                    <Lock className="h-3 w-3" />
                    <span>x-trace-id propagated across all 3 microservices</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Real-Time Order Result & Trace Feed */}
            <div className="mt-8 rounded-xl border border-[#E5DFD5] bg-[#FCFBF8] p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-[#B85D3B]" />
                  <h3 className="text-sm font-bold text-[#24201C]">
                    Order Result &amp; Real-Time Trace Feed
                  </h3>
                </div>
                <span className="text-xs text-[#6E665E]">
                  {recentOrders.length} recent requests
                </span>
              </div>

              <div className="mt-3 divide-y divide-[#ECE6DC]">
                {recentOrders.length === 0 ? (
                  <p className="py-4 text-xs text-[#6E665E]">
                    Place a simulated order above to view live trace IDs, latency, and checkout status.
                  </p>
                ) : (
                  recentOrders.map((ord) => (
                    <div
                      key={`${ord.orderId}-${ord.traceId}`}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                    >
                      <div className="flex items-center gap-2.5">
                        {ord.status === 'success' ? (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                        ) : (
                          <AlertOctagon className="h-4 w-4 shrink-0 text-rose-600" />
                        )}
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-[#24201C]">
                              {ord.orderId}
                            </span>
                            <TraceIdBadge traceId={ord.traceId} />
                            <span
                              className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-bold ${
                                Number(ord.httpStatus) >= 500
                                  ? 'bg-rose-100 text-rose-700'
                                  : 'bg-emerald-100 text-emerald-700'
                              }`}
                            >
                              HTTP {ord.httpStatus}
                            </span>
                            <span className="font-mono font-semibold text-[#574F47]">
                              {formatDurationMs(ord.latencyMs)}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-[#6E665E]">{ord.message}</div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-[#7D756C]">
                          {formatTimeShort(ord.timestamp)}
                        </span>
                        <button
                          type="button"
                          onClick={() => navigate(ord.incidentId ? `/incidents/${ord.incidentId}` : '/incidents')}
                          className="inline-flex items-center gap-1 rounded-md bg-[#24201C] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#3A342E]"
                        >
                          {ord.incidentId ? `Inspect ${ord.incidentId}` : 'View Incidents'}
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>

        {/* SECTION B — Chaos & Fault Injection Control Panel (Docked Dark Slate Deck) */}
        <div className="border-t border-slate-800 bg-[#0F172A] p-6 text-slate-100 xl:col-span-4 xl:border-l xl:border-t-0">
          <div className="space-y-5">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-rose-400">
                <Flame className="h-4 w-4" />
                Chaos Engineering Deck
              </div>
              <h2 className="mt-1 text-lg font-bold text-white">
                Fault Injection Console
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Triggers <code className="font-mono text-slate-300">POST /api/sandbox/fault</code> for scenarios{' '}
                <code className="font-mono text-slate-300">fault1..fault5</code>.
              </p>
            </div>

            {feedbackBanner && (
              <div
                className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                  feedbackBanner.tone === 'danger'
                    ? 'border-rose-500/35 bg-rose-500/15 text-rose-200'
                    : feedbackBanner.tone === 'success'
                    ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-200'
                    : 'border-indigo-500/35 bg-indigo-500/15 text-indigo-200'
                }`}
              >
                {feedbackBanner.text}
              </div>
            )}

            {/* Active Faults Indicator */}
            <div className="rounded-xl border border-slate-800 bg-[#0B1120] p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Active Fault Configs
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                    activeFaultBadges.length > 0
                      ? 'bg-rose-500/20 text-rose-300'
                      : 'bg-emerald-500/20 text-emerald-300'
                  }`}
                >
                  {activeFaultBadges.length} Active
                </span>
              </div>

              {activeFaultBadges.length === 0 ? (
                <div className="mt-3 flex items-center gap-2 text-xs text-emerald-400">
                  <CheckCircle2 className="h-4 w-4" />
                  All microservices at healthy default configuration.
                </div>
              ) : (
                <div className="mt-3 space-y-2">
                  {activeFaultBadges.map((item, idx) => (
                    <div
                      key={`${item.service}-${idx}`}
                      className="flex items-center justify-between rounded-lg border border-rose-500/35 bg-rose-950/40 px-3 py-2 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-rose-500 animate-ping" />
                        <span className="font-mono font-bold text-white">{item.service}</span>
                      </div>
                      <span className="rounded bg-rose-500/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-rose-300">
                        {item.label}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Fault Scenarios (fault1..fault5) */}
            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Select Fault Scenario
              </div>
              {FAULT_SCENARIOS.map((sc) => {
                const selected = selectedFault === sc.fault;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => setSelectedFault(sc.fault)}
                    className={`w-full rounded-xl border p-3 text-left transition ${
                      selected
                        ? 'border-rose-500 bg-rose-500/15 shadow-lg shadow-rose-500/10'
                        : 'border-slate-800 bg-[#0B1120] hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white">{sc.title}</span>
                      <span className="rounded-md border border-rose-500/30 bg-rose-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-rose-300">
                        {sc.badge}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                      {sc.description}
                    </p>
                  </button>
                );
              })}
            </div>

            {/* Decoy Toggle */}
            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-800 bg-[#0B1120] px-3.5 py-2.5 text-xs">
              <div>
                <div className="font-semibold text-slate-200">Include Red-Herring Decoy</div>
                <div className="text-[11px] text-slate-400">
                  Sets <code className="font-mono">enable_promo_banner=true</code> on order-service
                </div>
              </div>
              <input
                type="checkbox"
                checked={includeDecoy}
                onChange={(e) => setIncludeDecoy(e.target.checked)}
                className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-rose-500"
              />
            </label>

            {/* Action Buttons */}
            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                disabled={injecting}
                onClick={handleInjectFault}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-3 text-xs font-bold uppercase tracking-wider text-white shadow-lg shadow-rose-600/20 transition hover:bg-rose-700 disabled:opacity-50"
              >
                {injecting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Zap className="h-4 w-4" />
                )}
                Inject Fault {selectedFault.replace(/^fault/, '')}
              </button>

              <button
                type="button"
                disabled={burstRunning}
                onClick={handleTrafficBurst}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-indigo-500/40 bg-indigo-500/15 px-4 py-2.5 text-xs font-semibold text-indigo-200 transition hover:bg-indigo-500/25 disabled:opacity-50"
              >
                {burstRunning ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                Generate Traffic Burst (6 Orders + Ingest)
              </button>

              <button
                type="button"
                disabled={resetting}
                onClick={handleResetSandbox}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
              >
                <RotateCcw className={`h-4 w-4 ${resetting ? 'animate-spin' : ''}`} />
                Reset Sandbox
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
