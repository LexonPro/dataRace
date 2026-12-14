import * as React from "react";
import { CheckCircle2, Save } from "lucide-react";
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
import { PageHeader } from "@/components/PageHeader";
import { dataraceService } from "@/services/dataraceService";
import type { IsolationLevel, UserSettings } from "@/types/datarace";

export function SettingsPage() {
  const [settings, setSettings] = React.useState<UserSettings | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [saved, setSaved] = React.useState(false);

  React.useEffect(() => {
    void dataraceService.getSettings().then(setSettings);
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setSaved(false);
    try {
      const updated = await dataraceService.saveSettings(settings);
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
        description="Configure local analyzer defaults, trace playback cadence, and API integration endpoint."
      />

      {!settings ? (
        <div className="h-64 animate-pulse rounded-lg bg-[#171F2E]" />
      ) : (
        <form onSubmit={(e) => void handleSave(e)} className="max-w-2xl space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Workspace Preferences</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#F8FAFC]">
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
                    className="text-xs font-medium text-[#F8FAFC]"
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
                    className="text-xs font-medium text-[#F8FAFC]"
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
                <label className="flex items-center gap-2.5 text-xs text-[#F8FAFC] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.compactTables}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        compactTables: e.target.checked,
                      })
                    }
                    className="h-4 w-4 accent-[#6366F1]"
                  />
                  <span>Use compact row density in DataTables</span>
                </label>

                <label className="flex items-center gap-2.5 text-xs text-[#F8FAFC] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.showSampleBadge}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        showSampleBadge: e.target.checked,
                      })
                    }
                    className="h-4 w-4 accent-[#6366F1]"
                  />
                  <span>Display Sample Data badges on baseline views</span>
                </label>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-[#232D42]">
                {saved ? (
                  <span className="inline-flex items-center gap-1.5 text-xs text-[#86EFAC]">
                    <CheckCircle2 className="h-4 w-4" />
                    Preferences saved to localStorage
                  </span>
                ) : (
                  <span className="text-xs text-[#94A3B8]">
                    Stored locally in your browser
                  </span>
                )}
                <Button type="submit" disabled={saving}>
                  <Save className="h-4 w-4" />
                  <span>Save Preferences</span>
                </Button>
              </div>
            </CardContent>
          </Card>
        </form>
      )}
    </div>
  );
}
