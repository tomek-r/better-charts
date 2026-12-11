use super::super::{ExpectedReconciliation, ReconciliationStateKind, ReconciliationStatus};
use trading_core::protocol::{ReconcileError, ReconcileRequest, ReconcileSnapshot};

pub(crate) fn reconciliation_request_status(request: &ReconcileRequest) -> ReconciliationStatus {
    ReconciliationStatus {
        request_id: Some(request.request_id.clone()),
        account_login: Some(request.account_login.clone()),
        broker_server: Some(request.broker_server.clone()),
        history_from_ms: Some(request.history_from_ms),
        ..ReconciliationStatus::empty(
            ReconciliationStateKind::Pending,
            "waiting for terminal reconciliation snapshot",
        )
    }
}

pub(crate) fn reconciliation_snapshot_status(snapshot: &ReconcileSnapshot) -> ReconciliationStatus {
    let consistent = snapshot.complete && snapshot.sequence_before == snapshot.sequence_after;
    ReconciliationStatus {
        state: if consistent {
            ReconciliationStateKind::Complete
        } else {
            ReconciliationStateKind::Incomplete
        },
        request_id: Some(snapshot.request_id.clone()),
        snapshot_id: Some(snapshot.snapshot_id.clone()),
        account_login: Some(snapshot.account_login.clone()),
        broker_server: Some(snapshot.broker_server.clone()),
        captured_at_ms: Some(snapshot.captured_at_ms),
        history_from_ms: Some(snapshot.history_from_ms),
        history_to_ms: Some(snapshot.history_to_ms),
        sequence_before: Some(snapshot.sequence_before),
        sequence_after: Some(snapshot.sequence_after),
        position_count: snapshot.positions.len(),
        active_order_count: snapshot.active_orders.len(),
        history_order_count: snapshot.history_orders.len(),
        history_deal_count: snapshot.history_deals.len(),
        message: if consistent {
            Some("read-only broker snapshot accepted".into())
        } else {
            Some("snapshot is incomplete or account state changed during capture".into())
        },
    }
}

pub(crate) fn reconciliation_error_status(
    request: &ReconcileRequest,
    error: &ReconcileError,
) -> ReconciliationStatus {
    ReconciliationStatus {
        state: ReconciliationStateKind::Error,
        message: Some(format!("{}: {}", error.code, error.message)),
        ..reconciliation_request_status(request)
    }
}

pub(crate) fn accept_reconciliation_snapshot(
    expected: &mut Option<ExpectedReconciliation>,
    session_id: &str,
    snapshot: ReconcileSnapshot,
) -> Result<Option<ReconciliationStatus>, &'static str> {
    let Some(current) = expected.as_ref() else {
        return Ok(None);
    };
    if current.session_id != session_id || snapshot.request_id != current.request.request_id {
        return Ok(None);
    }
    snapshot.validate(&current.request)?;
    let status = reconciliation_snapshot_status(&snapshot);
    *expected = None;
    Ok(Some(status))
}

pub(crate) fn accept_reconciliation_error(
    expected: &mut Option<ExpectedReconciliation>,
    session_id: &str,
    error: ReconcileError,
) -> Result<Option<ReconciliationStatus>, &'static str> {
    let Some(current) = expected.as_ref() else {
        return Ok(None);
    };
    if current.session_id != session_id || error.request_id != current.request.request_id {
        return Ok(None);
    }
    error.validate(&current.request)?;
    let status = reconciliation_error_status(&current.request, &error);
    *expected = None;
    Ok(Some(status))
}
