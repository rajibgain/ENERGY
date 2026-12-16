import { useEffect, useRef, useState } from 'react';
import {
  Calendar, Check, CheckCircle2, Edit3, Plus, RotateCcw, Trash2, User, X,
} from 'lucide-react';
import { createTask, updateTask, deleteTask, errorMessage } from '../services/api';
import { validateVerificationReadings } from '../utils/taskValidation';

const EMPTY_TASK_DRAFT = {
  title: '',
  description: '',
  assigned_to: '',
  priority: 'medium',
  due_date: '',
  room_id: '',
};

export default function TaskManager({
  tasks, setTasks, rooms, organization, onRefresh, isDemo, canManage, canDelete = false,
}) {
  const [filter, setFilter] = useState('all');
  const [taskModal, setTaskModal] = useState(false);
  const [editingTask, setEditingTask] = useState(null);
  const [verifyModal, setVerifyModal] = useState(null);
  const [draft, setDraft] = useState(EMPTY_TASK_DRAFT);
  const [verifyReadings, setVerifyReadings] = useState({ before_kwh: '', after_kwh: '' });
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState(null);
  const [modalError, setModalError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const demoSeqRef = useRef(850);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!taskModal && !verifyModal) return undefined;
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || busy) return;
      if (taskModal) {
        setTaskModal(false);
        setEditingTask(null);
        setModalError('');
      }
      if (verifyModal) {
        setVerifyModal(null);
        setModalError('');
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [taskModal, verifyModal, busy]);

  const tariff = Number(organization?.tariffRate ?? 8.0);

  const filteredTasks = (tasks || []).filter((task) => {
    if (filter === 'all') return true;
    return task.status === filter;
  });

  const openCreateModal = () => {
    setEditingTask(null);
    setDraft(EMPTY_TASK_DRAFT);
    setModalError('');
    setTaskModal(true);
  };

  const openEditModal = (task) => {
    setEditingTask(task);
    setDraft({
      title: task.title || '',
      description: task.description || '',
      assigned_to: task.assigned_to || '',
      priority: task.priority || 'medium',
      due_date: task.due_date || '',
      room_id: task.room_id != null ? String(task.room_id) : '',
    });
    setModalError('');
    setTaskModal(true);
  };

  const closeTaskModal = () => {
    if (busy) return;
    setTaskModal(false);
    setEditingTask(null);
    setModalError('');
  };

  const handleSaveTask = async (e) => {
    e.preventDefault();
    if (!draft.title.trim()) {
      setModalError('Enter a task title.');
      return;
    }
    setModalError('');
    const payload = {
      title: draft.title.trim(),
      description: draft.description.trim(),
      assigned_to: draft.assigned_to.trim() || null,
      priority: draft.priority,
      due_date: draft.due_date || null,
      room_id: draft.room_id ? Number(draft.room_id) : null,
    };

    if (isDemo) {
      if (editingTask) {
        setTasks?.((prev) => (prev || []).map((item) => (
          item.id === editingTask.id ? { ...item, ...payload } : item
        )));
        setToast({ text: 'Demo task updated.', isError: false });
      } else {
        demoSeqRef.current += 1;
        const demoTask = {
          id: demoSeqRef.current,
          ...payload,
          status: 'open',
          before_reading_kwh: null,
          after_reading_kwh: null,
          verified_savings_kwh: null,
          verified_savings_inr: null,
          created_at: new Date().toISOString().slice(0, 10),
        };
        setTasks?.((prev) => [demoTask, ...(prev || [])]);
        setToast({ text: 'Demo task added to this browser session.', isError: false });
      }
      setDraft(EMPTY_TASK_DRAFT);
      setEditingTask(null);
      setTaskModal(false);
      return;
    }

    setBusy(true);
    try {
      if (editingTask) {
        await updateTask(editingTask.id, payload);
        setToast({ text: 'Audit task updated.', isError: false });
      } else {
        await createTask(payload);
        setToast({ text: 'Audit task created.', isError: false });
      }
      setDraft(EMPTY_TASK_DRAFT);
      setEditingTask(null);
      setTaskModal(false);
      if (onRefresh) await onRefresh();
    } catch (err) {
      setModalError(errorMessage(err, 'Failed to save task.'));
    } finally {
      setBusy(false);
    }
  };

  const handleStatusChange = async (task, nextStatus) => {
    if (busy) return;
    if (isDemo) {
      setTasks?.((prev) => (prev || []).map((item) => (
        item.id === task.id ? { ...item, status: nextStatus } : item
      )));
      setToast({ text: `Demo task marked ${nextStatus.replace('_', ' ')}.`, isError: false });
      return;
    }
    setBusy(true);
    try {
      await updateTask(task.id, { status: nextStatus });
      setToast({ text: `Task marked ${nextStatus.replace('_', ' ')}.`, isError: false });
      if (onRefresh) await onRefresh();
    } catch (err) {
      setToast({ text: errorMessage(err, 'Failed to update task status.'), isError: true });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (task) => {
    if (busy) return;
    setConfirmDeleteId(null);
    if (isDemo) {
      setTasks?.((prev) => (prev || []).filter((item) => item.id !== task.id));
      setToast({ text: 'Demo task removed.', isError: false });
      return;
    }
    setBusy(true);
    try {
      await deleteTask(task.id);
      setToast({ text: 'Audit task deleted.', isError: false });
      if (onRefresh) await onRefresh();
    } catch (err) {
      setToast({ text: errorMessage(err, 'Failed to delete task.'), isError: true });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveVerification = async (e) => {
    e.preventDefault();
    if (!verifyModal || busy) return;
    const validation = validateVerificationReadings(verifyReadings.before_kwh, verifyReadings.after_kwh);

    if (!validation.ok) {
      setModalError(validation.error);
      return;
    }
    setModalError('');
    const { beforeVal, afterVal } = validation;

    if (isDemo) {
      const savedKwh = Number((beforeVal - afterVal).toFixed(2));
      const savedInr = Number((savedKwh * tariff).toFixed(2));
      setTasks?.((prev) => (prev || []).map((item) => (
        item.id === verifyModal.id
          ? {
            ...item,
            status: 'completed',
            before_reading_kwh: beforeVal,
            after_reading_kwh: afterVal,
            verified_savings_kwh: savedKwh,
            verified_savings_inr: savedInr,
            completed_at: new Date().toISOString().slice(0, 10),
          }
          : item
      )));
      setVerifyModal(null);
      setVerifyReadings({ before_kwh: '', after_kwh: '' });
      setToast({ text: 'Saved verified savings in demo session.', isError: false });
      return;
    }

    setBusy(true);
    try {
      await updateTask(verifyModal.id, {
        status: 'completed',
        before_reading_kwh: beforeVal,
        after_reading_kwh: afterVal,
      });
      setVerifyModal(null);
      setVerifyReadings({ before_kwh: '', after_kwh: '' });
      setToast({ text: 'Verified meter savings logged successfully.', isError: false });
      if (onRefresh) await onRefresh();
    } catch (err) {
      setModalError(errorMessage(err, 'Failed to log verification.'));
    } finally {
      setBusy(false);
    }
  };

  const calculatePreviewSavings = () => {
    const b = parseFloat(verifyReadings.before_kwh);
    const a = parseFloat(verifyReadings.after_kwh);
    if (!Number.isNaN(b) && !Number.isNaN(a) && b >= 0 && a >= 0 && b >= a) {
      const savedKwh = b - a;
      const savedInr = savedKwh * tariff;
      return { kwh: savedKwh.toFixed(1), inr: savedInr.toLocaleString('en-IN', { maximumFractionDigits: 0 }) };
    }
    return null;
  };

  const preview = calculatePreviewSavings();

  return (
    <section className="ss-card ss-tasks-section" id="tasks" data-section>
      <div className="ss-card-heading">
        <div>
          <div className="ss-kicker"><span className="ss-kicker-dot" /> SAVING ACTIONS</div>
          <h2>Energy Saving Tasks &amp; Proof</h2>
          <p>List energy-saving fixes (like switching to LEDs or adding AC timers) and enter before-and-after meter readings to prove real savings.</p>
        </div>
        {canManage && (
          <button type="button" className="ss-btn-subtle" onClick={openCreateModal}>
            <Plus size={14} /> New Saving Task
          </button>
        )}
      </div>

      <div className="ss-filter-tabs" role="tablist" aria-label="Filter saving tasks">
        {['all', 'open', 'in_progress', 'completed', 'cancelled'].map((st) => (
          <button
            key={st}
            type="button"
            className={'ss-tab-pill' + (filter === st ? ' is-active' : '')}
            onClick={() => setFilter(st)}
          >
            {st === 'all' ? 'All Tasks' : st.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
            <span className="ss-tab-count">
              {st === 'all' ? (tasks || []).length : (tasks || []).filter((t) => t.status === st).length}
            </span>
          </button>
        ))}
      </div>

      {toast && (
        <div className={`ss-feedback-banner ${toast.isError ? 'is-error' : 'is-success'}`} role={toast.isError ? 'alert' : 'status'}>
          {toast.text}
        </div>
      )}

      {!filteredTasks.length ? (
        <div className="ss-chart-empty">
          <div className="ss-empty-mark"><CheckCircle2 size={22} /></div>
          <strong>No tasks in this view</strong>
          <span className="ss-chart-empty-copy">Create actionable tasks to track repairs, retrofits, and HVAC tuning.</span>
        </div>
      ) : (
        <div className="ss-tasks-grid">
          {filteredTasks.map((task) => {
            const roomObj = (rooms || []).find((r) => r.id === task.room_id);
            const confirmingDelete = confirmDeleteId === task.id;
            return (
              <article key={task.id} className="ss-task-card">
                <div className="ss-task-card-head">
                  <div className="ss-task-title-row">
                    <span className={`ss-priority-badge is-${task.priority}`}>
                      {task.priority}
                    </span>
                    <strong className="ss-task-title">{task.title}</strong>
                  </div>

                  <span className={`ss-status-badge ss-status-${task.status}`}>
                    <span className="ss-status-dot" aria-hidden="true" />
                    {task.status.replace('_', ' ')}
                  </span>
                </div>

                {task.description && (
                  <p className="ss-task-desc">{task.description}</p>
                )}

                <div className="ss-task-meta">
                  {task.assigned_to && (
                    <span><User size={13} /> {task.assigned_to}</span>
                  )}
                  {task.due_date && (
                    <span><Calendar size={13} /> Due: {task.due_date}</span>
                  )}
                  {roomObj && (
                    <span>Zone: <strong>{roomObj.name}</strong></span>
                  )}
                </div>

                {task.verified_savings_kwh != null && (
                  <div className="ss-task-verified-box">
                    <span>Verified Savings Logged:</span>
                    <strong>{task.verified_savings_kwh} units saved (₹{task.verified_savings_inr?.toLocaleString('en-IN')})</strong>
                  </div>
                )}

                {canManage && (
                  <div className="ss-task-actions">
                    {task.status !== 'completed' && task.status !== 'cancelled' && (
                      <button
                        type="button"
                        className="ss-btn-subtle"
                        disabled={busy}
                        onClick={() => {
                          setModalError('');
                          setVerifyModal(task);
                          setVerifyReadings({
                            before_kwh: task.before_reading_kwh != null ? String(task.before_reading_kwh) : '',
                            after_kwh: task.after_reading_kwh != null ? String(task.after_reading_kwh) : '',
                          });
                        }}
                      >
                        <Check size={13} /> Verify Meter Savings
                      </button>
                    )}
                    {task.status === 'open' && (
                      <button
                        type="button"
                        className="ss-btn-subtle"
                        disabled={busy}
                        onClick={() => handleStatusChange(task, 'in_progress')}
                      >
                        Start Task
                      </button>
                    )}
                    {task.status === 'in_progress' && (
                      <button
                        type="button"
                        className="ss-btn-subtle"
                        disabled={busy}
                        onClick={() => handleStatusChange(task, 'open')}
                      >
                        Pause
                      </button>
                    )}
                    {(task.status === 'completed' || task.status === 'cancelled') && (
                      <button
                        type="button"
                        className="ss-btn-subtle"
                        disabled={busy}
                        onClick={() => handleStatusChange(task, 'open')}
                      >
                        <RotateCcw size={12} /> Reopen
                      </button>
                    )}
                    {task.status !== 'completed' && task.status !== 'cancelled' && (
                      <button
                        type="button"
                        className="ss-btn-subtle"
                        disabled={busy}
                        onClick={() => handleStatusChange(task, 'cancelled')}
                      >
                        Cancel
                      </button>
                    )}
                    <button
                      type="button"
                      className="ss-btn-subtle"
                      disabled={busy}
                      onClick={() => openEditModal(task)}
                      aria-label={`Edit ${task.title}`}
                    >
                      <Edit3 size={12} /> Edit
                    </button>
                    {canDelete && (
                      confirmingDelete ? (
                        <div className="ss-inline-confirm">
                          <button
                            type="button"
                            className="ss-inline-confirm-danger"
                            disabled={busy}
                            onClick={() => handleDelete(task)}
                          >
                            Confirm delete
                          </button>
                          <button
                            type="button"
                            className="ss-inline-confirm-cancel"
                            disabled={busy}
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Keep
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="ss-btn-subtle is-danger"
                          disabled={busy}
                          onClick={() => setConfirmDeleteId(task.id)}
                          aria-label={`Delete ${task.title}`}
                        >
                          <Trash2 size={12} /> Delete
                        </button>
                      )
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {taskModal && (
        <div className="ss-modal-backdrop" onClick={closeTaskModal}>
          <div className="ss-modal" role="dialog" aria-modal="true" aria-labelledby="ss-task-modal-title" onClick={(e) => e.stopPropagation()}>
            <div className="ss-modal-head">
              <h3 id="ss-task-modal-title">{editingTask ? 'Edit Saving Task' : 'Create Saving Task'}</h3>
              <button type="button" className="ss-modal-close" onClick={closeTaskModal} aria-label="Close saving task form">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveTask}>
              {modalError && (
                <div className="ss-feedback-banner is-error" role="alert">
                  {modalError}
                </div>
              )}
              <div className="ss-modal-stack">
                <label className="ss-form-label">
                  <span>Task Title *</span>
                  <input
                    type="text"
                    required
                    minLength="2"
                    maxLength="180"
                    placeholder="e.g. Put automatic timer on AC"
                    value={draft.title}
                    onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                  />
                </label>
                <label className="ss-form-label">
                  <span>Notes / Details</span>
                  <textarea
                    rows={2}
                    maxLength="1000"
                    placeholder="Describe what needs to be changed or fixed…"
                    value={draft.description}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  />
                </label>
                <div className="ss-modal-grid-2">
                  <label className="ss-form-label">
                    <span>Assigned To</span>
                    <input
                      type="text"
                      maxLength="120"
                      placeholder="Person's name"
                      value={draft.assigned_to}
                      onChange={(e) => setDraft({ ...draft, assigned_to: e.target.value })}
                    />
                  </label>
                  <label className="ss-form-label">
                    <span>Priority</span>
                    <select
                      value={draft.priority}
                      onChange={(e) => setDraft({ ...draft, priority: e.target.value })}
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="critical">Critical</option>
                    </select>
                  </label>
                </div>
                <div className="ss-modal-grid-2">
                  <label className="ss-form-label">
                    <span>Due Date</span>
                    <input
                      type="date"
                      value={draft.due_date}
                      onChange={(e) => setDraft({ ...draft, due_date: e.target.value })}
                    />
                  </label>
                  <label className="ss-form-label">
                    <span>Associated Zone (Optional)</span>
                    <select
                      value={draft.room_id}
                      onChange={(e) => setDraft({ ...draft, room_id: e.target.value })}
                    >
                      <option value="">Portfolio / Unassigned</option>
                      {(rooms || []).map((r) => (
                        <option key={r.id} value={r.id}>{r.name} ({r.block})</option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
              <div className="ss-modal-actions-end ss-modal-actions-spaced">
                <button type="button" className="ss-btn-subtle" onClick={closeTaskModal} disabled={busy}>Cancel</button>
                <button type="submit" className="ss-btn-primary" disabled={busy}>
                  {busy ? 'Saving…' : editingTask ? 'Save Changes' : 'Create Task'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {verifyModal && (
        <div className="ss-modal-backdrop" onClick={() => !busy && setVerifyModal(null)}>
          <div className="ss-modal" role="dialog" aria-modal="true" aria-labelledby="ss-verify-task-title" onClick={(e) => e.stopPropagation()}>
            <div className="ss-modal-head">
              <h3 id="ss-verify-task-title">Verify Real Meter Savings</h3>
              <button type="button" className="ss-modal-close" onClick={() => !busy && setVerifyModal(null)} aria-label="Close meter savings verification">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveVerification}>
              {modalError && (
                <div className="ss-feedback-banner is-error" role="alert">
                  {modalError}
                </div>
              )}
              <p className="ss-modal-intro">
                Enter the meter reading before and after your fix to calculate the exact electricity units and money saved.
              </p>
              <div className="ss-modal-grid-2 ss-modal-grid-spaced">
                <label className="ss-form-label">
                  <span>Before Reading (kWh)</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    placeholder="e.g. 500.0"
                    value={verifyReadings.before_kwh}
                    onChange={(e) => setVerifyReadings({ ...verifyReadings, before_kwh: e.target.value })}
                  />
                </label>
                <label className="ss-form-label">
                  <span>After Reading (kWh)</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    placeholder="e.g. 350.0"
                    value={verifyReadings.after_kwh}
                    onChange={(e) => setVerifyReadings({ ...verifyReadings, after_kwh: e.target.value })}
                  />
                </label>
              </div>

              {preview && (
                <div className="ss-verify-preview">
                  <span>Calculated Proven Savings:</span>
                  <strong>{preview.kwh} kWh &nbsp;·&nbsp; ₹{preview.inr}</strong>
                  <small>Computed at current effective tariff of ₹{tariff}/kWh</small>
                </div>
              )}

              <div className="ss-modal-actions-end">
                <button type="button" className="ss-btn-subtle" onClick={() => !busy && setVerifyModal(null)} disabled={busy}>Cancel</button>
                <button type="submit" className="ss-btn-primary" disabled={busy}>
                  {busy ? 'Saving…' : 'Log Proven Savings & Complete'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}

