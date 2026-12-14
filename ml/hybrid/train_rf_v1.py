"""Train rf-v1 (production) on rf_v1_training_set.csv using only fields the backend has."""
import json, sys, numpy as np, pandas as pd, pathlib, joblib
from sklearn.ensemble import RandomForestClassifier
from sklearn.model_selection import GroupKFold
from sklearn.metrics import accuracy_score, f1_score, classification_report, confusion_matrix
H = pathlib.Path(__file__).resolve().parent; D = H / 'data'; M = H / 'model'; M.mkdir(exist_ok=True)
sys.path.insert(0, str(H)); from generate_hybrid import rule_v1, CONFIG_PATH
LV = ['calm', 'mild', 'moderate', 'high']
POSTURES = ['lying', 'sitting', 'standing', 'walking', 'running', 'trembling']
MISSING = -1.0

def featurize(d):
    """Same math must run in the edge function (see rf_v1_features.ts)."""
    f = pd.DataFrame(index=d.index)
    f['heart_rate_bpm'] = d.heart_rate_bpm
    f['hr_ratio'] = d.heart_rate_bpm / d.b_hr
    f['respiratory_rate_bpm'] = d.respiratory_rate_bpm
    f['rr_ratio'] = d.respiratory_rate_bpm / d.b_rr
    f['motion_activity'] = d.motion_activity
    for p in POSTURES: f['posture_' + p] = (d.posture == p).astype(float)
    f['ambient_temperature_c'] = d.ambient_temperature_c
    f['humidity_percent'] = d.humidity_percent
    f['hr_mean_last5_ratio'] = d.hr_mean_last5 / d.b_hr
    f['hr_sd_last5'] = d.hr_sd_last5
    f['hr_slope_last5'] = d.hr_slope_last5
    f['rr_mean_last5_ratio'] = d.rr_mean_last5 / d.b_rr
    return f.astype(float).fillna(MISSING)

d = pd.read_csv(D / 'rf_v1_training_set.csv', low_memory=False)
X, y, g = featurize(d), d.stress_level, d.dog_name
params = dict(n_estimators=100, max_depth=12, min_samples_leaf=10, class_weight='balanced', n_jobs=-1, random_state=42)

cfg = json.loads(CONFIG_PATH.read_text())
rule = [rule_v1(cfg, None if np.isnan(r.heart_rate_bpm) else r.heart_rate_bpm,
                None if np.isnan(r.respiratory_rate_bpm) else r.respiratory_rate_bpm,
                r.motion_activity, 'moving' if r.posture in ('walking', 'running') else r.posture,
                r.ambient_temperature_c, r.humidity_percent, r.b_hr, r.b_rr, [])[1] for r in d.itertuples()]
pred = pd.Series(index=d.index, dtype=object)
for tr, te in GroupKFold(4).split(X, y, g):
    pred.iloc[te] = RandomForestClassifier(**params).fit(X.iloc[tr], y.iloc[tr]).predict(X.iloc[te])
real = d.data_source.str.startswith('real')
res = {n: dict(accuracy=round(accuracy_score(y, p), 3), macro_f1=round(f1_score(y, p, average='macro'), 3),
               high_recall=round(float((pd.Series(p, index=d.index)[y == 'high'] != 'calm').mean()), 3),
               calm_false_alarm=round(float((pd.Series(p, index=d.index)[y == 'calm'] != 'calm').mean()), 3),
               real_rows_called_calm=round(float((pd.Series(p, index=d.index)[real] == 'calm').mean()), 3))
       for n, p in [('rule-v1', rule), ('rf-v1', pred)]}
print(pd.DataFrame(res).T.to_string())
print(classification_report(y, pred, labels=LV, digits=2))
print(pd.DataFrame(confusion_matrix(y, pred, labels=LV), LV, LV).to_string())

final = RandomForestClassifier(**params).fit(X, y)
imp = pd.Series(final.feature_importances_, X.columns).sort_values(ascending=False).round(3)
print(imp.to_string())
joblib.dump(final, M / 'rf_v1.joblib')
# portable JSON export for the Supabase edge function (Deno/TypeScript)
trees = []
for est in final.estimators_:
    t = est.tree_
    trees.append(dict(f=t.feature.tolist(), th=[round(v, 5) for v in t.threshold.tolist()],
                      l=t.children_left.tolist(), r=t.children_right.tolist(),
                      v=[[round(x, 4) for x in (row / row.sum())] for row in t.value[:, 0, :]]))
model = dict(model_version='rf-v1', classes=list(final.classes_), features=list(X.columns), missing_value=MISSING,
             postures=POSTURES, default_baselines=dict(heart_rate_bpm=65.0, respiratory_rate_bpm=17.0),
             trained_on='ml/hybrid/data/rf_v1_training_set.csv', cv=res, trees=trees)
(M / 'rf_v1.json').write_text(json.dumps(model, separators=(',', ':')))
(D / 'rf_v1_results.json').write_text(json.dumps(dict(cv=res, feature_importance=imp.to_dict()), indent=2))
print('model json MB', round((M / 'rf_v1.json').stat().st_size / 1e6, 2))
