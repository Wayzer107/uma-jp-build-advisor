// One occurrence per key. A pooled LB curve regularizes rare card stages.
export function basis({ ids, lbs, types, policy }, simple = false) {
  const counts = new Map();
  const terms = ["policy:" + policy];
  for (let i = 0; i < ids.length; i++) {
    const t = types[i],
      lb = lbs[i],
      n = (counts.get(t) ?? 0) + 1;
    counts.set(t, n);
    terms.push(t + ":" + n);
    for (let l = 1; l <= lb; l++) {
      const k = t + "/lb" + l;
      const ordinal = (counts.get(k) ?? 0) + 1;
      counts.set(k, ordinal);
      terms.push(k + ":" + ordinal);
    }
    if (!simple) terms.push("card:" + ids[i], "stage:" + ids[i] + "/" + lb);
  }
  return terms;
}
export function predict(model, row) {
  const v = model.mean.slice();
  for (const term of basis(row, model.simple)) {
    const weight = model.weights[term];
    if (weight) for (let k = 0; k < v.length; k++) v[k] += weight[k];
  }
  return v;
}
