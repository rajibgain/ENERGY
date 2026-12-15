import { useEffect, useState } from 'react';
import {
  CheckCircle2, Plus, Check, Trash2, User, Calendar
} from 'lucide-react';
import { createTask, updateTask, deleteTask, errorMessage } from '../services/api';
import { validateVerificationReadings } from '../utils/taskValidation';

export default function TaskManager({ tasks, setTasks, rooms, organization, onRefresh, isDemo, canManage }) {
  const [filter, setFilter] = useState('all');
  const [createModal, setCreateModal] = useState(false);
  const [verifyModal, setVerifyModal] = useState(null); // task object when verifying
  const [draft, setDraft] = useState({
    title: '',
    description: '',
    assigned_to: '',
    priority: 'medium',
    due_date: '',
    room_id: '',
  });
  const [verifyReadings, setVerifyReadings] = useState({ before_kwh: '', after_kwh: '' });
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [modalError, setModalError] = useState('');

  useEffect(() => {
    if (!createModal && !verifyModal) return undefined;
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || busy) return;
      if (createModal) {
        setCreateModal(false);
        setModalError('');
      }
      if (verifyModal) {
        setVerifyModal(null);
        setModalError('');
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [createModal, verifyModal, busy]);

  const tariff = organization?.tariffRate || 8.0;

  const filteredTasks = (tasks || []).filter((task) => {
    if (filter === 'all') return true;
    return task.status === filter;
  });

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!draft.title.trim()) {
      setModalError('Enter a task title.');
      return;
    }
    setModalError('');
    if (isDemo) {
      const demoTask = {
        id: Date.now(),
        title: draft.title.trim(),
        description: draft.description.trim(),
        assigned_to: draft.assigned_to.trim() || null,
        priority: draft.priority,
        due_date: draft.due_date || null,
        room_id: draft.room_id ? Number(draft.room_id) : null,
        status: 'open',
        before_reading_kwh: null,
        after_reading_kwh: null,
        verified_savings_kwh: null,
        verified_savings_inr: null,
        created_at: new Date().toISOString().slice(0, 10),
      };
      setTasks?.((prev) => [demoTask, ...(prev || [])]);
      setDraft({ title: '', description: '', assigned_to: '', priority: 'medium', due_date: '', room_id: '' });
      setToast('Demo task added to this browser session.');
      setCreateModal(false);
      return;
    }
    setBusy(true);
    try {
      await createTask({
        title: draft.title.trim(),
        description: draft.description.trim(),
        assigned_to: draft.assigned_to.trim() || null,
        priority: draft.priority,
        due_date: draft.due_date || null,
        room_id: draft.room_id ? Number(draft.room_id) : null,
      });
      setDraft({ title: '', description: '', assigned_to: '', priority: 'medium', due_date: '', room_id: '' });
      setCreateModal(false);
      setToast('Audit task created.');
      if (onRefresh) await onRefresh();
    } catch (err) {
      setModalError(errorMessage(err, 'Failed to create task.'));
    } finally {
      setBusy(false);
    }
  };

  const handleStatusChange = async (task, nextStatus) => {
    if (isDemo) {
      setTasks?.((prev) => (prev || []).map((item) => (
        item.id === task.id ? { ...item, status: nextStatus } : item
      )));
      setToast(`Demo task marked ${nextStatus.replace('_', ' ')}.`);
      return;
    }
    try {
      await updateTask(task.id, { status: nextStatus });
      if (onRefresh) await onRefresh();
    } catch (err) {
      setToast(errorMessage(err, 'Failed to update status.'));
    }
  };

  const handleDelete = async (task) => {
    if (!window.confirm(`Delete audit task "${task.title}"?`)) return;
    if (isDemo) {
      setTasks?.((prev) => (prev || []).filter((item) => item.id !== task.id));
      setToast('Demo task removed.');
      return;
    }
    try {
      await deleteTask(task.id);
      setToast('Audit task deleted.');
      if (onRefresh) await onRefresh();
    } catch (err) {
      setToast(errorMessage(err, 'Failed to delete task.'));
    }
  };

  const handleSaveVerification = async (e) => {
    e.preventDefault();
    if (!verifyModal) return;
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
      setToast('Saved verified savings in demo session.');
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
      setToast('Verified meter savings logged successfully!');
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
    if (!isNaN(b) && !isNaN(a) && b >= 0 && a >= 0 && b >= a) {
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
          <div className="ss-kicker"><span className="ss-kicker-dot" /> Corrective Actions</div>
          <h2>Energy Saving Tasks &amp; Proof</h2>
          <p>List energy-saving fixes (like switching to LEDs or adding AC timers) and enter before-and-after meter readings to prove real savings.</p>
        </div>
        {canManage && (
          <button className="ss-btn-subtle" onClick={() => { setModalError(''); setCreateModal(true); }}>
            <Plus size={14} /> New Saving Task
          </button>
        )}
      </div>

      <div className="ss-filter-tabs" style={{ display: 'flex', gap: '8px', margin: '14px 0 20px' }}>
        {['all', 'open', 'in_progress', 'completed'].map((st) => (
          <button
            key={st}
            className={'ss-tab-pill' + (filter === st ? ' is-active' : '')}
            onClick={() => setFilter(st)}
          >
            {st === 'all' ? 'All Tasks' : st.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
            <span style={{ marginLeft: '6px', opacity: 0.7 }}>
              {st === 'all' ? (tasks || []).length : (tasks || []).filter((t) => t.status === st).length}
            </span>
          </button>
        ))}
      </div>

      {toast && (
        <div style={{ padding: '8px 12px', background: '#eef2e6', color: '#19362a', borderRadius: '6px', fontSize: '12px', marginBottom: '14px' }}>
          {toast}
        </div>
      )}

      {!filteredTasks.length ? (
        <div className="ss-chart-empty">
          <div className="ss-empty-mark"><CheckCircle2 size={22} /></div>
          <strong>No tasks in this view</strong>
          <span style={{ fontSize: '12px', color: '#798076' }}>Create actionable tasks to track repairs, retrofits, and HVAC tuning.</span>
        </div>
      ) : (
        <div className="ss-tasks-grid" style={{ display: 'grid', gap: '12px' }}>
          {filteredTasks.map((task) => {
            const roomObj = (rooms || []).find((r) => r.id === task.room_id);
            return (
              <div key={task.id} className="ss-task-card" style={{
                background: '#fff',
                border: '1px solid #e1e3d8',
                borderRadius: '8px',
                padding: '16px',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div>
                    <span className={`ss-badge ss-badge-${task.priority}`} style={{
                      textTransform: 'capitalize', fontSize: '12px', fontWeight: 600, padding: '2px 8px', borderRadius: '4px',
                      background: task.priority === 'critical' || task.priority === 'high' ? '#fef2f2' : '#ecfdf3',
                      color: task.priority === 'critical' || task.priority === 'high' ? '#991b1b' : '#166534',
                      marginRight: '8px'
                    }}>
                      {task.priority}
                    </span>
                    <strong style={{ fontSize: '14px', color: '#1a2920' }}>{task.title}</strong>
                  </div>

                  <span className={`ss-status-badge ss-status-${task.status}`} style={{
                    fontSize: '11px', textTransform: 'capitalize', fontWeight: 600,
                    color: task.status === 'completed' ? '#2e6f40' : task.status === 'in_progress' ? '#1f4e79' : '#b25e00',
                  }}>
                    ● {task.status.replace('_', ' ')}
                  </span>
                </div>

                {task.description && (
                  <p style={{ margin: 0, fontSize: '12px', color: '#566055' }}>{task.description}</p>
                )}

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px', fontSize: '11px', color: '#798076', borderTop: '1px solid #f0f0e8', paddingTop: '10px' }}>
                  {task.assigned_to && (
                    <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <User size={12} /> {task.assigned_to}
                    </span>
                  )}
                  {task.due_date && (
                    <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <Calendar size={12} /> Due: {task.due_date}
                    </span>
                  )}
                  {roomObj && (
                    <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      Zone: <strong>{roomObj.name}</strong>
                    </span>
                  )}
                </div>

                {task.verified_savings_kwh != null && (
                  <div style={{
                    background: '#f1f8ea',
                    border: '1px solid #c8e6b8',
                    padding: '8px 12px',
                    borderRadius: '6px',
                    fontSize: '12px',
                    color: '#284e1b',
                    display: 'flex',
                    justifyContent: 'space-between',
                  }}>
                    <span>Verified Savings Logged:</span>
                    <strong>{task.verified_savings_kwh} units saved (₹{task.verified_savings_inr?.toLocaleString('en-IN')})</strong>
                  </div>
                )}

                {canManage && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', paddingTop: '4px' }}>
                    {task.status !== 'completed' && (
                      <button
                        className="ss-btn-subtle"
                        style={{ fontSize: '11px', padding: '4px 10px' }}
                        onClick={() => {
                          setModalError('');
                          setVerifyModal(task);
                          setVerifyReadings({
                            before_kwh: task.before_reading_kwh != null ? String(task.before_reading_kwh) : '',
                            after_kwh: task.after_reading_kwh != null ? String(task.after_reading_kwh) : '',
                          });
                        }}
                      >
                        <Check size={12} /> Verify Meter Savings
                      </button>
                    )}
                    {task.status === 'open' && (
                      <button
                        className="ss-btn-subtle"
                        style={{ fontSize: '11px', padding: '4px 10px' }}
                        onClick={() => handleStatusChange(task, 'in_progress')}
                      >
                        Start Task
                      </button>
                    )}
                    <button
                      type="button"
                      className="ss-btn-subtle"
                      style={{ fontSize: '11px', padding: '4px 10px', color: '#943216' }}
                      onClick={() => handleDelete(task)}
                      aria-label={`Delete ${task.title}`}
                    >
                      <Trash2 size={12} /> Delete
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Create Task Modal */}
      {createModal && (
        <div className="ss-modal-backdrop" onClick={() => !busy && setCreateModal(false)}>
          <div className="ss-modal" role="dialog" aria-modal="true" aria-label="Create Saving Task" onClick={(e) => e.stopPropagation()}>
            <div className="ss-modal-head">
              <h3>Create Saving Task</h3>
              <button className="ss-modal-close" onClick={() => setCreateModal(false)}>✕</button>
            </div>
            <form onSubmit={handleCreate}>
              {modalError && (
                <div role="alert" style={{ padding: '9px 12px', marginBottom: '12px', borderRadius: '6px', background: '#fff1ef', border: '1px solid #f0b8b0', color: '#8f291c', fontSize: '12px' }}>
                  {modalError}
                </div>
              )}
              <div style={{ display: 'grid', gap: '12px' }}>
                <label className="ss-form-label">
                  <span>Task Title *</span>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Put automatic timer on AC"
                    value={draft.title}
                    onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                  />
                </label>
                <label className="ss-form-label">
                  <span>Notes / Details</span>
                  <textarea
                    rows={2}
                    placeholder="Describe what needs to be changed or fixed..."
                    value={draft.description}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  />
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <label className="ss-form-label">
                    <span>Assigned To</span>
                    <input
                      type="text"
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
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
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
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '20px' }}>
                <button type="button" className="ss-btn-subtle" onClick={() => setCreateModal(false)}>Cancel</button>
                <button type="submit" className="ss-btn-primary" disabled={busy}>
                  {busy ? 'Saving…' : 'Create Task'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record Verification Modal */}
      {verifyModal && (
        <div className="ss-modal-backdrop" onClick={() => !busy && setVerifyModal(null)}>
          <div className="ss-modal" role="dialog" aria-modal="true" aria-label="Verify Real Meter Savings" onClick={(e) => e.stopPropagation()}>
            <div className="ss-modal-head">
              <h3>Verify Real Meter Savings</h3>
              <button className="ss-modal-close" onClick={() => setVerifyModal(null)}>✕</button>
            </div>
            <form onSubmit={handleSaveVerification}>
              {modalError && (
                <div role="alert" style={{ padding: '9px 12px', marginBottom: '12px', borderRadius: '6px', background: '#fff1ef', border: '1px solid #f0b8b0', color: '#8f291c', fontSize: '12px' }}>
                  {modalError}
                </div>
              )}
              <p style={{ fontSize: '13px', color: '#566055', marginBottom: '14px' }}>
                Enter the meter reading before and after your fix to calculate the exact electricity units and money saved.
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '16px' }}>
                <label className="ss-form-label">
                  <span>Reading Before Fix (units / kWh)</span>
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    required
                    placeholder="e.g. 500.0"
                    value={verifyReadings.before_kwh}
                    onChange={(e) => setVerifyReadings({ ...verifyReadings, before_kwh: e.target.value })}
                  />
                </label>
                <label className="ss-form-label">
                  <span>Reading After Fix (units / kWh)</span>
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    required
                    placeholder="e.g. 350.0"
                    value={verifyReadings.after_kwh}
                    onChange={(e) => setVerifyReadings({ ...verifyReadings, after_kwh: e.target.value })}
                  />
                </label>
              </div>

              {preview && (
                <div style={{
                  background: '#f2f9ed',
                  border: '1px solid #b7dfa4',
                  borderRadius: '6px',
                  padding: '12px',
                  marginBottom: '16px',
                  fontSize: '13px',
                }}>
                  <span style={{ color: '#274b1e' }}>Calculated Proven Savings:</span>
                  <strong style={{ display: 'block', fontSize: '16px', color: '#1b3b12', marginTop: '2px' }}>
                    {preview.kwh} kWh &nbsp;·&nbsp; ₹{preview.inr}
                  </strong>
                  <small style={{ color: '#5b7852', fontSize: '11px' }}>Computed at current effective tariff of ₹{tariff}/kWh</small>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="ss-btn-subtle" onClick={() => setVerifyModal(null)}>Cancel</button>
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

