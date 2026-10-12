import { mountSuspended } from '@nuxt/test-utils/runtime';
import { afterEach, describe, expect, it } from 'vitest';

import DecisionForm from '~/components/review/DecisionForm.vue';
import SuggestionPanel from '~/components/review/SuggestionPanel.vue';
import { CATEGORIES, flush, prediction } from './helpers';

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

describe('T8 DecisionForm', () => {
  const mount = (props: Record<string, unknown> = {}) =>
    mountSuspended(DecisionForm, { props: { prediction: prediction(), withheld: false, categories: CATEGORIES, fallbackDepartment: 'Needs Manual Review', ...props } });
  const pick = async (w: Awaited<ReturnType<typeof mount>>, value: string) => {
    await w.find(`input[value="${value}"]`).setValue(true);
    await flush();
  };
  // dialogs teleport to document.body; take the LAST send button (earlier mounts in this file leave theirs behind)
  const save = async (w: Awaited<ReturnType<typeof mount>>) => {
    await w.find('[data-testid="open-confirm"]').trigger('click');
    await flush(20);
    const buttons = document.body.querySelectorAll('[data-testid="send-decision"]');
    expect(buttons.length).toBeGreaterThan(0);
    (buttons[buttons.length - 1] as HTMLElement).click();
    await flush();
  };
  afterEach(() => { document.body.innerHTML = ''; });

  it('Confirm emits {decision: confirmed} and is disabled without a suggested category', async () => {
    const w = await mount();
    await pick(w, 'confirmed');
    expect(w.find('[data-testid="will-go-to"]').text()).toContain('Public Works Department');
    await save(w);
    expect(w.emitted('submit')).toEqual([[{ decision: 'confirmed' }]]);

    const none = await mount({ prediction: prediction({ predicted_category: null, predicted_department: 'Needs Manual Review', needs_manual_review: true }) });
    expect((none.find('input[value="confirmed"]').element as HTMLInputElement).disabled).toBe(true);
  });

  it('Correct excludes the suggested category, shows the table department and emits the category and note', async () => {
    const w = await mount();
    await pick(w, 'corrected');
    const select = w.findComponent({ name: 'VSelect' });
    const items = select.props('items') as string[];
    expect(items).not.toContain('Road Infrastructure');
    expect(items).toHaveLength(9);
    await select.vm.$emit('update:modelValue', 'Waste & Sanitation');
    await flush();
    expect(w.find('[data-testid="will-go-to"]').text()).toContain('Will go to: Sanitation Department');
    await w.find('textarea').setValue('it is garbage, not a pothole');
    await save(w);
    expect(w.emitted('submit')).toEqual([[{ decision: 'corrected', final_category: 'Waste & Sanitation', correction_note: 'it is garbage, not a pothole' }]]);
  });

  it('Refer emits no category and shows the fallback department', async () => {
    const w = await mount();
    await pick(w, 'referred');
    expect(w.find('[data-testid="will-go-to"]').text()).toContain('Will go to: Needs Manual Review');
    await save(w);
    const payload = (w.emitted('submit') as unknown[][])[0][0] as Record<string, unknown>;
    expect(payload).toEqual({ decision: 'referred' });
    expect('final_category' in payload).toBe(false);
  });

  it('T13 blind mode: no Confirm or Correct; the reviewer picks from all ten categories and saves a blind_label', async () => {
    const w = await mount({ prediction: null, withheld: true });
    expect(w.find('input[value="confirmed"]').exists()).toBe(false);
    expect(w.find('input[value="corrected"]').exists()).toBe(false);
    expect(w.find('input[value="referred"]').exists()).toBe(true);
    await pick(w, 'blind_label');
    const select = w.findComponent({ name: 'VSelect' });
    expect(select.props('items')).toHaveLength(10);
    expect(w.text()).toContain("Choose the category yourself; the model's suggestion is hidden so your label stays independent.");
    expect(w.find('[data-testid="open-confirm"]').text()).toBe('Save label');
    await select.vm.$emit('update:modelValue', 'Road Infrastructure');
    await flush();
    expect(w.find('[data-testid="will-go-to"]').text()).toContain('Public Works Department');
    await save(w);
    const payload = (w.emitted('submit') as unknown[][])[0][0] as Record<string, unknown>;
    expect(payload).toEqual({ decision: 'blind_label', final_category: 'Road Infrastructure' });
    expect('reviewer_id' in payload).toBe(false);
  });

  it('T13 blind mode: Refer works and sends no category', async () => {
    const w = await mount({ prediction: null, withheld: true });
    await pick(w, 'referred');
    await save(w);
    expect((w.emitted('submit') as unknown[][])[0][0]).toEqual({ decision: 'referred' });
  });

  it('Issue C: one decision is sent once; the buttons stay disabled until the save finishes', async () => {
    const w = await mount();
    await pick(w, 'confirmed');
    await w.find('[data-testid="open-confirm"]').trigger('click');
    await flush(20);
    const send = [...document.body.querySelectorAll('[data-testid="send-decision"]')].pop() as HTMLElement;
    send.click();
    send.click();
    await flush();
    expect(w.emitted('submit')).toHaveLength(1);
    expect((w.find('[data-testid="open-confirm"]').element as HTMLButtonElement).disabled).toBe(true);
    await w.setProps({ busy: true });
    await w.setProps({ busy: false });                                          // the save finished (e.g. it failed): the form is usable again
    await flush();
    expect((w.find('[data-testid="open-confirm"]').element as HTMLButtonElement).disabled).toBe(false);
  });

  it('Issue C: the confirmation dialog warns when the complaint already has reviews', async () => {
    const w = await mount({ existingReviews: 2 });
    await pick(w, 'confirmed');
    await w.find('[data-testid="open-confirm"]').trigger('click');
    await flush(20);
    const warnings = document.body.querySelectorAll('[data-testid="dialog-repeat-warning"]');
    expect(warnings[warnings.length - 1]?.textContent).toContain('already has 2 reviews. Saving adds another review record');
  });
});
