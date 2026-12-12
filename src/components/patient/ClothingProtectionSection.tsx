import {
  CLOTHING_DEFAULT_INTEGRITY,
  CLOTHING_PRESETS,
  CLOTHING_ZONE_META,
} from '../../engine/constants';
import type {
  ClothingProtectionConfig,
  ClothingProtectionMode,
  ClothingZone,
  ClothingZoneCoverage,
  PatientConfig,
} from '../../engine/types';
import { SliderNumericRow } from '../ui/SliderNumericRow';

interface ClothingProtectionSectionProps {
  patient: PatientConfig;
  onChange: (next: PatientConfig) => void;
  onUpdateClothing: (next: ClothingProtectionConfig) => void;
}

export function ClothingProtectionSection({
  patient,
  onChange,
  onUpdateClothing,
}: ClothingProtectionSectionProps) {
  const cp = patient.clothingProtection;

  return (
    <div
      role="group"
      aria-label="穿衣防护模拟设置"
      style={{ borderTop: '1px solid var(--border)', paddingTop: 7, display: 'flex', flexDirection: 'column', gap: 6 }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
        <label className="control-label" htmlFor="patient-clothing-mode">
          穿衣与体表酸蚀模拟
        </label>
        <select
          id="patient-clothing-mode"
          className="ui-select"
          style={{ width: 'auto', minWidth: 155 }}
          value={cp.mode}
          onChange={(e) =>
            onUpdateClothing({
              ...cp,
              mode: e.target.value as ClothingProtectionMode,
            })
          }
        >
          <option value="simple">简化模拟 (按生物防护率)</option>
          <option value="detailed">详细穿衣 (4区遮挡+熔穿)</option>
        </select>
      </div>

      {cp.mode === 'simple' ? (
        <div className="dose-sub" style={{ lineHeight: 1.4 }}>
          按上方「衣物生物防护」折算体表裸露比例（0%=全裸，100%=挡下体表酸蚀），不追踪单件衣物耐久熔穿。
        </div>
      ) : (
        <>
          <div className="quick-chips" role="group" aria-label="穿衣防护预设">
            {CLOTHING_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  onChange({
                    ...patient,
                    touchProtection: preset.touchProtection,
                    clothingProtection: {
                      mode: 'detailed',
                      zones: { ...preset.zones },
                      integrity: preset.integrity,
                    },
                  })
                }
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="grid-2" style={{ gap: 6 }}>
            {CLOTHING_ZONE_META.map(({ zone, label }) => (
              <div key={zone}>
                <label
                  className="control-label"
                  htmlFor={`patient-clothing-zone-${zone}`}
                  style={{ marginBottom: 3, display: 'block' }}
                >
                  {label}
                </label>
                <select
                  id={`patient-clothing-zone-${zone}`}
                  className="ui-select"
                  style={{ width: '100%' }}
                  value={cp.zones[zone]}
                  onChange={(e) =>
                    onUpdateClothing({
                      ...cp,
                      zones: {
                        ...cp.zones,
                        [zone as ClothingZone]: e.target.value as ClothingZoneCoverage,
                      },
                    })
                  }
                >
                  <option value="none">裸露无衣</option>
                  <option value="normal">常规衣物 (可熔穿)</option>
                  <option value="acidproof">耐酸护具 (UNACIDABLE)</option>
                </select>
              </div>
            ))}
          </div>

          <SliderNumericRow
            id="patient-clothing-integrity"
            label="衣物耐久"
            value={cp.integrity}
            min={20}
            max={400}
            numericMin={10}
            numericMax={1000}
            step={10}
            numericStep={10}
            integer
            fallback={CLOTHING_DEFAULT_INTEGRITY}
            numericAriaLabel="衣物初始耐久"
            onChange={(v) => onUpdateClothing({ ...cp, integrity: v })}
          />
        </>
      )}
    </div>
  );
}
