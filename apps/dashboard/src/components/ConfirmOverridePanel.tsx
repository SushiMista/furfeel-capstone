import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient.ts";
import {
  addStressLabel,
  buildStressLabelInsert,
  fetchStressLabels,
  type StressLabelWithVet,
} from "../lib/queries.ts";
import { friendlyError } from "../lib/errors.ts";
import { formatPhilippineTime } from "../lib/time.ts";
import { useAuth } from "../lib/useAuth.ts";
import { StressLevelBadge } from "./StressLevelBadge.tsx";
import { Badge } from "./ui/badge.tsx";
import { Button } from "./ui/button.tsx";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card.tsx";
import { Textarea } from "./ui/input.tsx";
import { useToast } from "./ui/toast.tsx";
import type { StressClassification, StressLevel } from "../../../../packages/shared/types/index.ts";

const LEVELS: StressLevel[] = ["calm", "mild", "moderate", "high"];

/** Confirm/override stress (docs/05 module 2): the vet checks the level the rules gave
 * and records the right one. Every save is a stress_labels row, the ground truth for
 * measuring rule-v1 and training a later model. Pass `latest` only while it is current
 * (lib/freshness.ts), because the vet is judging the dog as it is now. */
export function ConfirmOverridePanel({
  dogId,
  latest,
}: {
  dogId: string;
  latest: StressClassification | null;
}) {
  const { session } = useAuth();
  const toast = useToast();
  const [labels, setLabels] = useState<StressLabelWithVet[]>([]);
  // A pick keeps the reading it was made against. Newer readings arrive while the vet
  // types a note, and the answer must not land on one of those.
  const [pick, setPick] = useState<{
    level: StressLevel;
    reading: StressClassification | null;
  } | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reading = pick ? pick.reading : latest;

  const load = useCallback(async () => {
    try {
      setLabels(await fetchStressLabels(supabase, dogId));
    } catch (err) {
      setError(friendlyError(err, "load past answers"));
    }
  }, [dogId]);

  useEffect(() => {
    load();
  }, [load]);

  async function save() {
    const userId = session?.user.id;
    if (!userId || !pick) return;
    setSaving(true);
    setError(null);
    try {
      await addStressLabel(
        supabase,
        buildStressLabelInsert(dogId, userId, pick.level, pick.reading, note),
      );
      setPick(null);
      setNote("");
      toast("success", "Answer saved");
      await load();
    } catch (err) {
      setError(friendlyError(err, "save your answer"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Is this stress level right?</CardTitle>
        <CardDescription>
          Your answers show how often FurFeel gets it right, and can train a better version later.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {reading ? (
          <p className="m-0 flex flex-wrap items-center gap-2 text-sm text-ink">
            FurFeel says <StressLevelBadge level={reading.stress_level} />
            <span className="text-xs text-ink-muted">{formatPhilippineTime(reading.created_at)}</span>
          </p>
        ) : (
          <p className="m-0 text-sm text-ink-muted">
            The collar isn&apos;t sending right now. You can still save what you see, but it
            won&apos;t be matched to a reading.
          </p>
        )}

        <fieldset className="m-0 border-0 p-0">
          <legend className="mb-2 p-0 text-sm font-semibold text-ink">What do you see?</legend>
          <div className="flex flex-wrap gap-2">
            {LEVELS.map((level) => (
              <label
                key={level}
                className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-hairline bg-surface px-4 text-sm font-semibold capitalize text-ink-muted transition-colors duration-fast hover:bg-surface-alt has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-[:checked]:text-brand-strong"
              >
                <input
                  type="radio"
                  name="stress-level"
                  className="accent-brand"
                  checked={pick?.level === level}
                  onChange={() => setPick({ level, reading: latest })}
                />
                {level}
              </label>
            ))}
          </div>
        </fieldset>

        <Textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          aria-label="Note"
          placeholder="Optional note, such as panting or pacing"
          rows={2}
        />

        {error && (
          <p role="alert" className="m-0 rounded-sm bg-high-soft px-3 py-2 text-sm text-high-fg">
            {error}
          </p>
        )}

        <Button className="self-start" onClick={save} disabled={saving || !pick}>
          {saving
            ? "Saving…"
            : !pick?.reading
              ? "Save"
              : pick.level === pick.reading.stress_level
                ? "Confirm"
                : "Save correction"}
        </Button>

        <div>
          <h3 className="mb-2 mt-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">
            Past answers
          </h3>
          {labels.length === 0 ? (
            <p className="m-0 text-sm text-ink-muted">None yet</p>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {labels.map((l) => (
                <li
                  key={l.id}
                  className="flex flex-wrap items-center gap-2 rounded-md bg-surface-alt px-3 py-2"
                >
                  <StressLevelBadge level={l.confirmed_level} />
                  {l.agreed_with_model !== null && (
                    <Badge variant={l.agreed_with_model ? "outline" : "default"}>
                      {l.agreed_with_model ? "Agreed with FurFeel" : "Corrected FurFeel"}
                    </Badge>
                  )}
                  <span className="text-xs text-ink-muted">
                    {l.vet?.name ?? "Clinic staff"} · {formatPhilippineTime(l.created_at)}
                  </span>
                  {l.note && <span className="w-full text-sm text-ink">{l.note}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
