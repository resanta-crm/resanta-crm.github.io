export function median(values) {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  const mid = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[mid] : (ordered[mid - 1] + ordered[mid]) / 2;
}

export function twoSidedSignTest(values) {
  const wins = values.filter(value => value > 0).length;
  const losses = values.filter(value => value < 0).length;
  const n = wins + losses;
  if (!n) return 1;
  let probability = 2 ** -n;
  let tail = probability;
  for (let k = 1; k <= Math.min(wins, losses); k++) {
    probability *= (n - k + 1) / k;
    tail += probability;
  }
  return Math.min(1, 2 * tail);
}

export function blockMedianInterval(values) {
  if (!values.length) return [null, null];
  let seed = 7463;
  const samples = [];
  for (let b = 0; b < 499; b++) {
    const block = values.map(() => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return values[Math.floor(seed / 2 ** 32 * values.length)];
    });
    samples.push(median(block));
  }
  samples.sort((a, b) => a - b);
  return [samples[12], samples[486]];
}

export function adjustHolm(hypotheses) {
  const tested = hypotheses.filter(row => row.p_value !== null).sort((a, b) => a.p_value - b.p_value);
  let largest = 0;
  tested.forEach((row, i) => {
    largest = Math.min(1, Math.max(largest, row.p_value * (tested.length - i)));
    row.q_value = largest;
  });
}

function sigmoid(value) {
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, value))));
}

function average(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

// A deterministic local baseline comparison. Fit moments on the train days only.
export function forecastTop10(samples) {
  const dates = [...new Set(samples.map(row => row.day))].sort();
  if (dates.length < 8) return {status: 'insufficient_data', reason: 'Менее восьми дней с точными сопоставимыми позициями.'};
  const cutoff = Math.floor(dates.length * 0.75);
  const trainBefore = dates[cutoff - 1];
  const testFrom = dates[cutoff];
  const train = samples.filter(row => row.day < trainBefore);
  const test = samples.filter(row => row.day >= testFrom);
  const hasBothClasses = set => set.some(row => row.target === 0) && set.some(row => row.target === 1);
  if (train.length < 60 || test.length < 20 || !hasBothClasses(train) || !hasBothClasses(test)) {
    return {status: 'insufficient_data', reason: 'Недостаточно двух классов, наблюдений или будущих дат для разделения.', train_n: train.length, test_n: test.length};
  }

  const size = train[0].features.length;
  const centers = Array.from({length: size}, (_, i) => average(train.map(row => row.features[i])));
  const spreads = centers.map((center, i) => Math.sqrt(average(train.map(row => (row.features[i] - center) ** 2))) || 1);
  const design = row => [1, ...row.features.map((value, i) => Math.max(-6, Math.min(6, (value - centers[i]) / spreads[i])))];
  const features = train.map(design);
  const weights = Array(size + 1).fill(0);
  const predict = feature => sigmoid(feature.reduce((sum, value, i) => sum + value * weights[i], 0));
  for (let epoch = 0; epoch < 160; epoch++) {
    const gradient = weights.map((weight, i) => i ? .03 * weight : 0);
    for (let i = 0; i < train.length; i++) {
      const row = features[i];
      const residual = (predict(row) - train[i].target) / train.length;
      row.forEach((value, j) => { gradient[j] += residual * value; });
    }
    gradient.forEach((value, i) => { weights[i] -= .16 * value; });
  }
  const brier = average(test.map(row => (predict(design(row)) - row.target) ** 2));
  const baseline = average(test.map(row => (row.previous_top10 - row.target) ** 2));
  return {
    status: brier + .01 < baseline ? 'improves_baseline' : 'baseline_retained',
    method: 'Регуляризованная логистическая регрессия, прогноз наблюдаемого топ‑10 на следующие даты.',
    train_n: train.length, test_n: test.length, train_before: trainBefore, test_from: testFrom,
    brier, baseline_brier: baseline,
    reason: 'Сравнение с последней точной позицией по тому же запросу. Строки с пропуском исключены; эффект факторов этим тестом не измеряется.',
  };
}
