"""Turn the two public datasets into 2-minute windows with the same
columns FurFeel produces: heart_rate_bpm, hrv_rmssd_ms, hrv_sdnn_ms, breathing_rate_bpm."""
import ast, numpy as np, pandas as pd, pathlib
R = pathlib.Path(__file__).resolve().parents[1] / 'real_data'
OUT = pathlib.Path(__file__).resolve().parent / 'data'; OUT.mkdir(exist_ok=True)
WIN = 120.0

def rr_feats(rr_s):
    rr = np.asarray(rr_s, float) * 1000
    rr = rr[(rr > 250) & (rr < 2000)]            # physiological range for dogs
    if len(rr) < 30: return None
    d = np.diff(rr)
    return dict(heart_rate_bpm=60000 / rr.mean(), hrv_rmssd_ms=np.sqrt(np.mean(d**2)),
                hrv_sdnn_ms=rr.std(ddof=1), n_beats=len(rr))

# ---------- Invoxia (rest / sleep at home, ECG + video-counted breathing)
inv = pd.read_csv(R / 'invoxia' / 'dataset.csv'); rows = []
for _, r in inv.iterrows():
    if not isinstance(r.ecg_pulses, str): continue
    p = np.array(ast.literal_eval(r.ecg_pulses))
    bad = ast.literal_eval(r.bad_ecg) if isinstance(r.bad_ecg, str) else []
    br = ast.literal_eval(r.segments_br) if isinstance(r.segments_br, str) else []
    for w0 in np.arange(0, r.duration - WIN + 1, WIN):
        w1 = w0 + WIN
        if any(b0 < w1 and b1 > w0 for b0, b1 in bad): continue   # skip noisy ECG
        pw = p[(p >= w0) & (p < w1)]
        f = rr_feats(np.diff(pw))
        if not f: continue
        brv = [s['value'] for s in br if s['deb'] < w1 and s['fin'] > w0]
        rows.append(dict(source='real:invoxia_zenodo8020390', recording_id=r._id, window_start_s=w0,
                         dog_id=f'INV{int(r.pet_id):02d}', breed=r.breeds, weight_kg=r.weight, age_years=r.age,
                         context='rest_sleep_home', breathing_rate_bpm=np.mean(brv) if brv else np.nan, **f))
iv = pd.DataFrame(rows); iv.to_csv(OUT / 'real_invoxia_windows.csv', index=False)

# ---------- Shimamura (RRI before / during / after animal-assisted activity)
raw = pd.read_csv(R / 'shimamura_hrv_stress/Repository/:RRI_data.csv', header=None, encoding='utf-8-sig')
rows = []
for c in raw.columns:
    dog, trial, phase = raw.iloc[0, c].strip(), raw.iloc[1, c], raw.iloc[2, c].strip()
    rr = pd.to_numeric(raw.iloc[3:, c], errors='coerce').values
    t = np.nancumsum(rr); ok = ~np.isnan(rr)
    for w0 in np.arange(0, t[-1] - WIN + 1, WIN):
        m = ok & (t >= w0) & (t < w0 + WIN)
        if m.sum() < 0.8 * (t[(t >= w0) & (t < w0 + WIN)].size or 1): continue
        f = rr_feats(rr[m])
        if f: rows.append(dict(source='real:shimamura_zenodo19383015', dog_id='SHI_' + dog.split()[-1],
                               trial=int(trial), phase=phase, window_start_s=w0,
                               context={'PRE':'before_session','DARA':'during_assisted_activity','POST':'after_session'}[phase], **f))
sh = pd.DataFrame(rows); sh.to_csv(OUT / 'real_shimamura_windows.csv', index=False)

print('Invoxia windows', len(iv), 'dogs', iv.dog_id.nunique(), '| BR present', iv.breathing_rate_bpm.notna().sum())
small = iv[iv.weight_kg <= 12]
print('Invoxia <=12kg windows', len(small), 'dogs', small.dog_id.nunique())
print(small[['heart_rate_bpm','hrv_rmssd_ms','hrv_sdnn_ms','breathing_rate_bpm']].describe().round(1).to_string())
print(iv[['heart_rate_bpm','hrv_rmssd_ms','hrv_sdnn_ms','breathing_rate_bpm']].describe().round(1).to_string())
print('Shimamura windows', len(sh))
print(sh.groupby('phase')[['heart_rate_bpm','hrv_rmssd_ms','hrv_sdnn_ms']].agg(['mean','std','count']).round(1).to_string())
print(sh.groupby(['dog_id','phase']).heart_rate_bpm.mean().unstack().round(1))
