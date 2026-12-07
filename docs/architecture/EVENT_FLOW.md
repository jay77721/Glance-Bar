# Event Flow

## Canonical path

```text
HubProvider
  -> connectProviderToEventBus
  -> HubEventBus
  -> aggregateDesktopStatusInput
  -> SchedulerService
  -> renderDesktopStatusTemplate
```

Every source, whether mock or native-backed, follows this path. A provider does not choose the visible template or import UI. A template does not call `invoke` or subscribe to a provider.

## Event bus

`createHubEventBus` stores immutable event snapshots, replaces events by id, expires stale entries, and notifies subscribers. The desktop subscribes with `expireInRealTime` and passes the full active snapshot, including tasks, to aggregation. While that subscription is active, the bus discards expired observations on mutation and also wakes at the nearest deadline. Unsubscribing the last live consumer cancels the timer. The provider adapter isolates one failed publish from unrelated events in the same batch.

System-performance observations use a stable logical event id. Each poll
replaces the previous Resident sample and carries bounded quality/code facts;
this is what lets a transient IPC failure render `Stale`/`Unavailable` rather
than silently keeping an old Live value. The desktop hook clears its cached
system payload when the bus snapshot no longer contains an active event.

The native clipboard monitor uses the first successful read as its baseline.
A change to nonempty text emits only the observation timestamp. The IPC
listener projects legacy payloads to that same shape. Each notice replaces
one clipboard event and expires five seconds after its timestamp. While a
higher-priority card is active, the same deadline still applies.

## Aggregation, resolution, and scheduling

Aggregation turns active hub events and runtime facts into desktop-status inputs. On the live desktop, effects feed available kinds and manual selections to the stateful scheduler. React renders its selected kind against the current observations. An explicitly chosen guest with no current observation shows an empty card without actions. Standalone snapshots can use the pure resolver. Both paths treat `preferredUntil` as an absolute, exclusive deadline. A new selection pins its card for 20 seconds from that click.

## Refresh and fallback

Feature hooks may request a runtime refresh, but all runtime access remains behind `src/runtime`. In a non-Tauri environment, providers and runtime functions return safe fallback behavior so the showcase and tests remain usable.
