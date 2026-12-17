import * as React from "react";
import { CheckCircle2, RotateCcw, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ErrorState } from "@/components/ErrorState";
import { PageHeader } from "@/components/PageHeader";
import { dataraceService } from "@/services/dataraceService";
import type { IsolationLevel, UserSettings } from "@/types/datarace";

const FALLBACK_DEFAULTS: UserSettings = {
  defaultDatabase: "PostgreSQL 16",
  defaultIsolationLevel: "READ COMMITTED",
  playbackSpeedMs: 850,
  autoRefreshIntervalSec: 0,
  compactTables: false,
  showSampleBadge: true,
  apiBaseUrl: "http://127.0.0.1:8000",
};

export function SettingsPage() {
  const [settings, setSettings] = React.useState<UserSettings | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [saved, setSaved] = React.useState(false);

  const loadSettings = React.useCallback(async () => {
    setError(null);
    try {
      const data = await dataraceService.getSettings();
      setSettings(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load saved preferences."
      );
    }
  }, []);

  React.useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const updated = await dataraceService.saveSettings(settings);
      setSettings(updated);
      setSaved(true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to persist preferences."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    setSaved(false);
    try {
      const updated = await dataraceService.saveSettings(FALLBACK_DEFAULTS);
      setSettings(updated);
      setSaved(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Configure local analyzer defaults, trace playback cadence, table density, and FastAPI integration endpoint."
      />

      {error ? (
        <ErrorState message={error} onRetry={() => void loadSettings()} />
      ) : !settings ? (
        <div className="h-64 animate-pulse rounded-lg bg-[#E2E8F0]/70" />
      ) : (
        <form onSubmit={(e) => void handleSave(e)} className="max-w-2xl space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Workspace Preferences</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#0F172A]">
                  Default PostgreSQL Isolation Level
                </label>
                <Select
                  value={settings.defaultIsolationLevel}
                  onValueChange={(v) =>
                    setSettings({
                      ...settings,
                      defaultIsolationLevel: v as IsolationLevel,
                    })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="READ COMMITTED">READ COMMITTED</SelectItem>
                    <SelectItem value="REPEATABLE READ">REPEATABLE READ</SelectItem>
                    <SelectItem value="SERIALIZABLE">SERIALIZABLE</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="playback-ms"
                    className="text-xs font-medium text-[#0F172A]"
                  >
                    Trace Playback Step Interval (ms)
                  </label>
                  <Input
                    id="playback-ms"
                    type="number"
                    min={200}
                    max={3000}
                    value={settings.playbackSpeedMs}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        playbackSpeedMs: Number(e.target.value) || 850,
                      })
                    }
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="api-base"
                    className="text-xs font-medium text-[#0F172A]"
                  >
                    FastAPI Backend Base URL
                  </label>
                  <Input
                    id="api-base"
                    value={settings.apiBaseUrl}
                    onChange={(e) =>
                      setSettings({ ...settings, apiBaseUrl: e.target.value })
                    }
                    className="font-mono text-xs"
                  />
                </div>
              </div>

              <div className="space-y-2 pt-2">
                <label className="flex items-center gap-2.5 text-xs text-[#0F172A] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.compactTables}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        compactTables: e.target.checked,
                      })
                    }
                    className="h-4 w-4 accent-[#4F46E5]"
                  />
                  <span>Use compact row density in DataTables</span>
                </label>

                <label className="flex items-center gap-2.5 text-xs text-[#0F172A] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.showSampleBadge}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        showSampleBadge: e.target.checked,
                      })
                    }
                    className="h-4 w-4 accent-[#4F46E5]"
                  />
                  <span>Display Sample Data badges on baseline views</span>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#E2E8F0]">
                {saved ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#15803D]">
                    <CheckCircle2 className="h-4 w-4" />
                    Preferences saved to localStorage
                  </span>
                ) : (
                  <span className="text-xs text-[#64748B]">
                    Stored locally in your browser
                  </span>
                )}
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={saving}
                    onClick={() => void handleReset()}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Reset</span>
                  </Button>
                  <Button type="submit" disabled={saving}>
                    <Save className="h-4 w-4" />
                    <span>Save Preferences</span>
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </form>
      )}
    </div>
  );
}
