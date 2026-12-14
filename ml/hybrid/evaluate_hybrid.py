"""Evaluate rule-v1 vs Random Forest on the hybrid dataset + an external check on real dogs."""
import json, numpy as np, pandas as pd, pathlib
from sklearn.ensemble import RandomForestClassifier
from sklearn.model_selection import GroupKFold
from sklearn.metrics import accuracy_score, f1_score, roc_auc_score, confusion_matrix
from scipy.stats import spearmanr
D = pathlib.Path(__file__).resolve().parent / 'data'
LV = ['calm', 'mild', 'moderate', 'high']
df = pd.read_csv(D / 'hybrid_small_dog_telemetry.csv', low_memory=False)
df = df[df.is_valid.astype(bool)].copy()

def add_ratios(d, base_mask):
    b = d[base_mask].groupby('dog_name')[['heart_rate_bpm', 'respiratory_rate_bpm', 'hrv_rmssd_ms']].median()
    b.columns = ['b_hr', 'b_rr', 'b_rmssd']
    d = d.join(b, on='dog_name')
    d['hr_ratio'] = d.heart_rate_bpm / d.b_hr
    d['rr_ratio'] = d.respiratory_rate_bpm / d.b_rr
    d['rmssd_ratio'] = d.hrv_rmssd_ms / d.b_rmssd
    d['sdnn_rmssd'] = d.hrv_sdnn_ms / d.hrv_rmssd_ms
    return d
# per-dog baseline = median of that dog's lying readings (what the app can learn from history)
df = add_ratios(df, df.posture == 'lying')
for p in ['lying', 'sitting', 'standing', 'moving']:
    df['pos_' + p] = (df.posture == p).astype(float)

PHYS = ['heart_rate_bpm', 'hr_ratio', 'hrv_rmssd_ms', 'rmssd_ratio', 'hrv_sdnn_ms', 'sdnn_rmssd']
FULL_NOHRV = ['heart_rate_bpm', 'hr_ratio', 'respiratory_rate_bpm', 'rr_ratio', 'motion_activity',
              'pos_lying', 'pos_sitting', 'pos_standing', 'pos_moving', 'ambient_temperature_c', 'humidity_percent']
FULL = FULL_NOHRV + ['hrv_rmssd_ms', 'rmssd_ratio', 'hrv_sdnn_ms', 'sdnn_rmssd']
y = df.stress_level; g = df.dog_name
rf = lambda: RandomForestClassifier(n_estimators=300, min_samples_leaf=5, class_weight='balanced',
                                    n_jobs=-1, random_state=42)
res = {}
def cv(feats, name):
    pred = pd.Series(index=df.index, dtype=object)
    for tr, te in GroupKFold(n_splits=4).split(df, y, g):
        m = rf().fit(df.iloc[tr][feats], y.iloc[tr]); pred.iloc[te] = m.predict(df.iloc[te][feats])
    out = dict(accuracy=accuracy_score(y, pred), macro_f1=f1_score(y, pred, average='macro'))
    real = df.data_source.str.startswith('real')
    out['real_rows_predicted_calm'] = float((pred[real] == 'calm').mean())
    res[name] = {k: round(v, 3) for k, v in out.items()}
    return pred
rule = df.rule_v1_level
real = df.data_source.str.startswith('real')
res['rule-v1'] = dict(accuracy=round(accuracy_score(y, rule), 3), macro_f1=round(f1_score(y, rule, average='macro'), 3),
                      real_rows_predicted_calm=round(float((rule[real] == 'calm').mean()), 3))
cv(FULL_NOHRV, 'RF without HRV'); p_full = cv(FULL, 'RF with HRV'); cv(PHYS, 'RF physiology only (HR+HRV)')
print(pd.DataFrame(res).T.to_string())
cm = pd.DataFrame(confusion_matrix(y, p_full, labels=LV), index=LV, columns=LV)
print('\nRF with HRV confusion (rows=label):\n', cm.to_string())

# ---------- external check: Shimamura real dogs (never in training rows)
sh = pd.read_csv(D / 'real_shimamura_windows.csv')
sh['dog_name'] = sh.dog_id
b = sh[sh.phase == 'PRE'].groupby('dog_name')[['heart_rate_bpm', 'hrv_rmssd_ms']].median()
b.columns = ['b_hr', 'b_rmssd']; sh = sh.join(b, on='dog_name')
sh['hr_ratio'] = sh.heart_rate_bpm / sh.b_hr; sh['rmssd_ratio'] = sh.hrv_rmssd_ms / sh.b_rmssd
sh['sdnn_rmssd'] = sh.hrv_sdnn_ms / sh.hrv_rmssd_ms
m = rf().fit(df[PHYS], y)
proba = m.predict_proba(sh[PHYS]); calm_i = list(m.classes_).index('calm')
sh['p_stress'] = 1 - proba[:, calm_i]; sh['pred'] = m.classes_[proba.argmax(1)]
ext = sh.groupby('phase').agg(windows=('p_stress', 'size'), mean_p_stress=('p_stress', 'mean'),
                              pct_not_calm=('pred', lambda s: (s != 'calm').mean())).round(3)
print('\nExternal check on Shimamura real dogs (physiology-only RF):\n', ext.to_string())
pd_ = sh[sh.phase.isin(['PRE', 'DARA'])]
auc = roc_auc_score(pd_.phase == 'DARA', pd_.p_stress); print('AUC session vs before:', round(auc, 3))
# cortisol link: per dog x trial, change in cortisol vs change in model stress
cort = pd.read_csv(pathlib.Path(__file__).resolve().parents[1] / 'real_data/shimamura_hrv_stress/Repository/:cortisol_data.csv',
                   header=None, encoding='utf-8-sig')
pairs = []
for _, r in cort.iloc[2:].iterrows():
    dog = 'SHI_' + str(r[0]).split()[-1]
    for t in range(1, 5):
        pre, dara = pd.to_numeric(r[t], errors='coerce'), pd.to_numeric(r[4 + t], errors='coerce')
        a = sh[(sh.dog_name == dog) & (sh.trial == t)]
        if a.phase.eq('PRE').any() and a.phase.eq('DARA').any():
            pairs.append((dara - pre, a[a.phase == 'DARA'].p_stress.mean() - a[a.phase == 'PRE'].p_stress.mean()))
pairs = [p for p in pairs if not any(np.isnan(p))]
rho, pv = spearmanr(*zip(*pairs)) if len(pairs) > 3 else (np.nan, np.nan)
print(f'cortisol change vs model stress change: Spearman rho={rho:.2f} p={pv:.2f} (n={len(pairs)} dog-trials)')
res['external_shimamura'] = dict(by_phase=ext.reset_index().to_dict('records'), auc_session_vs_before=round(auc, 3),
                                 cortisol_spearman_rho=None if np.isnan(rho) else round(float(rho), 2),
                                 cortisol_p=None if np.isnan(pv) else round(float(pv), 2), cortisol_n=len(pairs))
imp = pd.Series(rf().fit(df[FULL], y).feature_importances_, FULL).sort_values(ascending=False).round(3)
print('\nfeature importance (RF with HRV):\n', imp.to_string())
res['feature_importance'] = imp.to_dict()
(D / 'evaluation_results.json').write_text(json.dumps(res, indent=2, default=str))
