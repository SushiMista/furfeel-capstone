import json, pandas as pd, numpy as np, matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt, pathlib
H = pathlib.Path(__file__).resolve().parent; D = H / 'data'; S = H / 'screenshots'
real = pd.read_csv(D / 'real_invoxia_windows.csv'); real = real[real.weight_kg <= 12]
v1 = pd.read_csv(H.parent / 'synthetic/data/synthetic_small_dog_telemetry.csv', low_memory=False)
v2 = pd.read_csv(D / 'hybrid_small_dog_telemetry.csv', low_memory=False)
sel = lambda d: d[d.gt_scenario.isin(['sleep', 'rest'])]
C = dict(real='#2a6f97', v1='#c8553d', v2='#6a994e')
fig, ax = plt.subplots(1, 3, figsize=(15, 4.4))
for a, (col_r, col_s, t, rng) in zip(ax, [('heart_rate_bpm', 'heart_rate_bpm', 'Heart rate (bpm)', (30, 170)),
                                         ('hrv_rmssd_ms', 'hrv_rmssd_ms', 'HRV RMSSD (ms)', (0, 900)),
                                         ('breathing_rate_bpm', 'respiratory_rate_bpm', 'Breathing (breaths/min)', (0, 50))]):
    bins = np.linspace(*rng, 45)
    a.hist(real[col_r].dropna(), bins, density=True, alpha=.55, color=C['real'], label='REAL small dogs (Invoxia ECG)')
    a.hist(pd.to_numeric(sel(v1)[col_s], errors='coerce').dropna(), bins, density=True, histtype='step', lw=2, color=C['v1'], label='v1 synthetic (before)')
    a.hist(pd.to_numeric(sel(v2)[col_s], errors='coerce').dropna(), bins, density=True, histtype='step', lw=2, color=C['v2'], label='v2 hybrid (calibrated)')
    a.set_title(t); a.set_yticks([]); a.spines[['top', 'right', 'left']].set_visible(False)
ax[0].legend(frameon=False, fontsize=9)
fig.suptitle('Resting / sleeping windows: real dogs vs synthetic before and after calibration', fontsize=13)
fig.tight_layout(); fig.savefig(S / '1_real_vs_synthetic_calibration.png', dpi=150); plt.close()

r = json.loads((D / 'evaluation_results.json').read_text())
fig, ax = plt.subplots(1, 2, figsize=(13, 4.4))
names = ['rule-v1', 'RF without HRV', 'RF with HRV']
x = np.arange(3); acc = [r[n]['accuracy'] for n in names]; f1 = [r[n]['macro_f1'] for n in names]
ax[0].bar(x - .18, acc, .36, label='Accuracy', color='#2a6f97'); ax[0].bar(x + .18, f1, .36, label='Macro F1', color='#a9d6e5')
for i in range(3): ax[0].text(i - .18, acc[i] + .01, f'{acc[i]:.2f}', ha='center'); ax[0].text(i + .18, f1[i] + .01, f'{f1[i]:.2f}', ha='center')
ax[0].set_xticks(x, names); ax[0].set_ylim(0, 1); ax[0].legend(frameon=False); ax[0].set_title('Leave-dogs-out test (hybrid dataset, 28 dogs)')
ph = pd.DataFrame(r['external_shimamura']['by_phase']).set_index('phase').loc[['PRE', 'DARA', 'POST']]
ax[1].bar(['Before session', 'During session', 'After session'], ph.pct_not_calm, color=['#6a994e', '#c8553d', '#a7c957'])
for i, v in enumerate(ph.pct_not_calm): ax[1].text(i, v + .01, f'{v:.0%}  (n={int(ph.windows.iloc[i])})', ha='center')
ax[1].set_ylim(0, 1); ax[1].set_title(f"External check, 4 REAL dogs never trained on (AUC {r['external_shimamura']['auc_session_vs_before']})")
ax[1].set_ylabel('windows classified "not calm"')
for a in ax: a.spines[['top', 'right']].set_visible(False)
fig.tight_layout(); fig.savefig(S / '2_model_results.png', dpi=150); plt.close()

mix = v2.data_source.value_counts()
fig, a = plt.subplots(figsize=(7, 4))
a.barh(mix.index[::-1], mix.values[::-1], color=['#2a6f97', '#a9d6e5', '#c8553d'][:len(mix)])
for i, v in enumerate(mix.values[::-1]): a.text(v, i, f' {v:,}', va='center')
a.set_title('Hybrid dataset composition (rows)'); a.spines[['top', 'right']].set_visible(False)
fig.tight_layout(); fig.savefig(S / '3_dataset_composition.png', dpi=150)
print('ok')
