import { mountSuspended } from '@nuxt/test-utils/runtime';
import { afterEach, describe, expect, it } from 'vitest';

import DecisionForm from '~/components/review/DecisionForm.vue';
import SuggestionPanel from '~/components/review/SuggestionPanel.vue';
import { CATEGORIES, DEPARTMENTS, flush, prediction } from './helpers';

describe('T7 SuggestionPanel', () => {
  it('shows category, labelled confidence, department and the not-yet-routed heading', async () => {
    const w = await mountSuspended(SuggestionPanel, { props: { prediction: prediction(), withheld: false } });
    expect(w.text()).toContain('Model suggestion (not yet routed)');
    expect(w.find('[data-testid="suggested-category"]').text()).toBe('Road Infrastructure');
    expect(w.text()).toContain('Calibrated confidence');
    expect(w.find('[data-testid="confidence-value"]').text()).toBe('99.6 %');
    expect(w.find('[data-testid="suggested-department"]').text()).toBe('Public Works Department');
    expect(w.find('[data-testid="confident-text"]').text()).toBe('Confident suggestion (at or above the 0.65 threshold)');
    expect(w.find('[data-testid="model-version"]').text()).toContain('linear_svm@2026-09-20T22:50:32+00:00');
    expect(w.find('[data-testid="manual-review-chip"]').exists()).toBe(false);
  });

  it('shows the warning chip and the review_reason verbatim for a manual-review prediction', async () => {
    const reason = 'confidence 0.571 is below the 0.65 threshold';
    const w = await mountSuspended(SuggestionPanel, {
      props: { prediction: prediction({ predicted_category: 'Public Health & Pests', confidence: 0.5713, needs_manual_review: true, review_reason: reason, predicted_department: 'Needs Manual Review' }), withheld: false },
    });
    expect(w.find('[data-testid="manual-review-chip"]').text()).toBe('Needs manual review');
    expect(w.find('[data-testid="review-reason"]').text()).toBe(reason);
    expect(w.find('[data-testid="confidence-value"]').text()).toBe('57.1 %');
  });

  it('takes the threshold from threshold_used, never a constant', async () => {
    const w = await mountSuspended(SuggestionPanel, { props: { prediction: prediction({ threshold_used: 0.8 }), withheld: false } });
    expect(w.find('[data-testid="confident-text"]').text()).toBe('Confident suggestion (at or above the 0.8 threshold)');
  });

  it('a null category shows "No category suggested"; a decision margin is never a percentage', async () => {
    const w = await mountSuspended(SuggestionPanel, {
      props: { prediction: prediction({ predicted_category: null, confidence: null, confidence_type: 'not_applicable', needs_manual_review: true, review_reason: 'complaint text is empty or too short to classify', predicted_department: 'Needs Manual Review' }), withheld: false },
    });
    expect(w.find('[data-testid="suggested-category"]').text()).toBe('No category suggested');
    expect(w.text()).toContain('No confidence available');
    const m = await mountSuspended(SuggestionPanel, { props: { prediction: prediction({ confidence: 1.234, confidence_type: 'decision_margin' }), withheld: false } });
    expect(m.text()).toContain('Decision margin (not a probability)');
    expect(m.find('[data-testid="confidence-value"]').text()).toBe('1.234');
  });

  it('a withheld prediction shows the blind notice and no suggestion', async () => {
    const w = await mountSuspended(SuggestionPanel, { props: { prediction: null, withheld: true } });
    expect(w.text()).toContain('hidden for blind labelling');
    expect(w.find('[data-testid="suggested-category"]').exists()).toBe(false);
  });
});

describe('T8 DecisionForm (office workflow: approve, forward, reject)', () => {
  const ROADS = 'Public Works Department';
  const BINS = 'Sanitation Department';
  const OFFICES = DEPARTMENTS.map((d) => d.name);
  const mount = (props: Record<string, unknown> = {}) =>
    mountSuspended(DecisionForm, {
      props: { prediction: prediction(), withheld: false, categories: CATEGORIES, departments: OFFICES, office: ROADS, currentOffice: ROADS, ...props },
    });
  type W = Awaited<ReturnType<typeof mount>>;
  const pick = async (w: W, value: string) => {
    await w.find(`input[value="${value}"]`).setValue(true);
    await flush();
  };
  const select = (w: W, testId: string) => w.findAllComponents({ name: 'VSelect' }).find((s) => s.attributes('data-testid') === testId)!;
  // dialogs teleport to document.body; take the LAST send button (earlier mounts in this file leave theirs behind)
  const save = async (w: W) => {
    await w.find('[data-testid="open-confirm"]').trigger('click');
    await flush(20);
    const buttons = document.body.querySelectorAll('[data-testid="send-decision"]');
    expect(buttons.length).toBeGreaterThan(0);
    (buttons[buttons.length - 1] as HTMLElement).click();
    await flush();
  };
  const submitDisabled = (w: W) => (w.find('[data-testid="open-confirm"]').element as HTMLButtonElement).disabled;
  afterEach(() => { document.body.innerHTML = ''; });

  it('Approve starts from the suggested category, offers only the office\'s categories, and sends confirmed', async () => {
    const w = await mount();
    expect(w.find('input[value="referred"]').exists()).toBe(false);
    await pick(w, 'approve');
    expect(select(w, 'category-select').props('items')).toEqual(['Road Infrastructure', 'Street Lighting & Signals']);
    expect(select(w, 'category-select').props('modelValue')).toBe('Road Infrastructure');
    expect(w.find('[data-testid="will-go-to"]').text()).toContain(`Approved for ${ROADS}, category Road Infrastructure.`);
    expect(w.find('[data-testid="open-confirm"]').text()).toBe('Approve');
    await save(w);
    expect(w.emitted('submit')).toEqual([[{ decision: 'confirmed' }]]);
  });

  it('approving with another of the office\'s categories sends corrected with the note', async () => {
    const w = await mount();
    await pick(w, 'approve');
    await select(w, 'category-select').vm.$emit('update:modelValue', 'Street Lighting & Signals');
    await flush();
    await w.find('textarea').setValue('a broken street light, not a pothole');
    await save(w);
    expect(w.emitted('submit')).toEqual([[{ decision: 'corrected', final_category: 'Street Lighting & Signals', correction_note: 'a broken street light, not a pothole' }]]);
  });

  it('a suggestion that belongs to another office is not preselected; the hint says to forward it', async () => {
    const w = await mount({ prediction: prediction({ predicted_category: 'Waste & Sanitation', predicted_department: BINS }) });
    await pick(w, 'approve');
    expect(select(w, 'category-select').props('modelValue')).toBeNull();
    expect(w.text()).toContain(`belongs to ${BINS}; forward it there if that is right`);
    expect(submitDisabled(w)).toBe(true);
  });

  it('Forward lists every other office and sends forward_to with an optional note, never a category', async () => {
    const w = await mount();
    await pick(w, 'forwarded');
    expect(select(w, 'office-select').props('items')).toEqual(OFFICES.filter((o) => o !== ROADS));
    expect(submitDisabled(w)).toBe(true);
    await select(w, 'office-select').vm.$emit('update:modelValue', BINS);
    await flush();
    expect(w.find('[data-testid="will-go-to"]').text()).toContain(`Moves to the queue of ${BINS}.`);
    expect(w.find('[data-testid="open-confirm"]').text()).toBe('Forward');
    await w.find('textarea').setValue('overflowing bins');
    await save(w);
    const payload = (w.emitted('submit') as unknown[][])[0][0] as Record<string, unknown>;
    expect(payload).toEqual({ decision: 'forwarded', forward_to: BINS, correction_note: 'overflowing bins' });
    expect('final_category' in payload).toBe(false);
  });

  it('Reject needs a reason and sends it; nothing is deleted', async () => {
    const w = await mount();
    await pick(w, 'rejected');
    expect(submitDisabled(w)).toBe(true);
    expect(w.find('[data-testid="will-go-to"]').text()).toContain('Marked as rejected. It stays on record with Public Works Department; nothing is deleted.');
    await w.find('textarea').setValue('   ');
    expect(submitDisabled(w)).toBe(true);
    await w.find('textarea').setValue('a joke: there is no such street');
    await flush();
    expect(submitDisabled(w)).toBe(false);
    expect(w.find('[data-testid="open-confirm"]').text()).toBe('Reject complaint');
    await save(w);
    expect(w.emitted('submit')).toEqual([[{ decision: 'rejected', correction_note: 'a joke: there is no such street' }]]);
  });

  it('the triage office cannot approve (no category belongs to it): it forwards or rejects', async () => {
    const triage = 'Needs Manual Review';
    const w = await mount({ office: triage, currentOffice: triage, prediction: prediction({ needs_manual_review: true, predicted_department: triage }) });
    expect((w.find('input[value="approve"]').element as HTMLInputElement).disabled).toBe(true);
    expect(w.find('[data-testid="no-own-categories"]').text()).toContain('No category belongs to Needs Manual Review');
    await pick(w, 'forwarded');
    expect(select(w, 'office-select').props('items')).toContain(ROADS);
    expect(select(w, 'office-select').props('items')).not.toContain(triage);
  });

  it('an account without an office (from before offices were required) may approve with any category', async () => {
    const w = await mount({ office: null });
    await pick(w, 'approve');
    expect(select(w, 'category-select').props('items')).toHaveLength(10);
  });

  it('T13 blind mode: approve means choosing the category yourself, among the office\'s categories; saves a blind_label', async () => {
    const w = await mount({ prediction: null, withheld: true });
    expect(w.find('input[value="approve"]').exists()).toBe(false);
    await pick(w, 'blind_label');
    expect(select(w, 'category-select').props('items')).toEqual(['Road Infrastructure', 'Street Lighting & Signals']);
    expect(select(w, 'category-select').props('modelValue')).toBeNull();
    expect(w.text()).toContain("Choose the category yourself; the model's suggestion is hidden so your label stays independent.");
    expect(w.find('[data-testid="open-confirm"]').text()).toBe('Save label');
    await select(w, 'category-select').vm.$emit('update:modelValue', 'Road Infrastructure');
    await flush();
    await save(w);
    const payload = (w.emitted('submit') as unknown[][])[0][0] as Record<string, unknown>;
    expect(payload).toEqual({ decision: 'blind_label', final_category: 'Road Infrastructure' });
    expect('reviewer_id' in payload).toBe(false);
  });

  it('T13 blind mode: forwarding and rejecting still work without revealing anything', async () => {
    const w = await mount({ prediction: null, withheld: true });
    await pick(w, 'forwarded');
    await select(w, 'office-select').vm.$emit('update:modelValue', BINS);
    await flush();
    await save(w);
    expect((w.emitted('submit') as unknown[][])[0][0]).toEqual({ decision: 'forwarded', forward_to: BINS });
  });

  it('Issue C: one decision is sent once; the buttons stay disabled until the save finishes', async () => {
    const w = await mount();
    await pick(w, 'approve');
    await w.find('[data-testid="open-confirm"]').trigger('click');
    await flush(20);
    const send = [...document.body.querySelectorAll('[data-testid="send-decision"]')].pop() as HTMLElement;
    send.click();
    send.click();
    await flush();
    expect(w.emitted('submit')).toHaveLength(1);
    expect(submitDisabled(w)).toBe(true);
    await w.setProps({ busy: true });
    await w.setProps({ busy: false });                                          // the save finished (e.g. it failed): the form is usable again
    await flush();
    expect(submitDisabled(w)).toBe(false);
  });

  it('Issue C: the confirmation dialog warns when the complaint already has decisions', async () => {
    const w = await mount({ existingReviews: 2 });
    await pick(w, 'approve');
    await w.find('[data-testid="open-confirm"]').trigger('click');
    await flush(20);
    const warnings = document.body.querySelectorAll('[data-testid="dialog-repeat-warning"]');
    expect(warnings[warnings.length - 1]?.textContent).toContain('already has 2 reviews. Saving adds another review record');
  });
});