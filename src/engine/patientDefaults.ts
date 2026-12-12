import {
  BLOOD_VOLUME_NORMAL,
  BODYTEMP_NORMAL,
  CLOTHING_DEFAULT_INTEGRITY,
  clamp,
} from './constants';
import type {
  ClothingProtectionConfig,
  DoseEvent,
  PatientConfig,
  RngMode,
  SimScenario,
} from './types';

export const DEFAULT_DURATION_SECONDS = 0;
export const DEFAULT_RNG_MODE: RngMode = 'expected';
export const DEFAULT_SEED = 42;

export function makeDefaultClothingProtection(): ClothingProtectionConfig {
  return {
    mode: 'simple',
    zones: { head: 'none', chest: 'normal', arms: 'normal', legs: 'normal' },
    integrity: CLOTHING_DEFAULT_INTEGRITY,
  };
}

export function makeBasePatient(overrides: Partial<PatientConfig> = {}): PatientConfig {
  const defaultClothing = makeDefaultClothingProtection();
  return {
    brute: 0,
    burn: 0,
    tox: 0,
    oxy: 0,
    stamina: 0,
    liverType: 'organic',
    metabolismEfficiency: 1.0,
    bloodVolume: BLOOD_VOLUME_NORMAL,
    bleedFlow: 0,
    woundSeverity: 'none',
    woundCount: 0,
    bodyTemp: BODYTEMP_NORMAL,
    ambientTemp: 293.15,
    environment: 'normal',
    onFire: false,
    fireStacks: 0,
    irradiated: false,
    unconscious: false,
    inStasis: false,
    touchProtection: 0,
    husked: false,
    ...overrides,
    clothingProtection: overrides.clothingProtection
      ? {
          mode: overrides.clothingProtection.mode,
          zones: { ...defaultClothing.zones, ...overrides.clothingProtection.zones },
          integrity: clamp(
            Math.round(overrides.clothingProtection.integrity ?? defaultClothing.integrity),
            10,
            1000,
          ),
        }
      : defaultClothing,
    allergies: overrides.allergies ? [...overrides.allergies] : [],
    chemicalAllergy: overrides.chemicalAllergy ?? false,
    organs: {
      liver: 0,
      heart: 0,
      lungs: 0,
      stomach: 0,
      brain: 0,
      eyes: 0,
      ears: 0,
      ...(overrides.organs ?? {}),
    },
  };
}

export function createBlankScenario(): SimScenario {
  return {
    patient: makeBasePatient(),
    doses: [],
    durationSeconds: DEFAULT_DURATION_SECONDS,
    rngMode: DEFAULT_RNG_MODE,
    seed: DEFAULT_SEED,
  };
}

export function clonePatient(patient: PatientConfig): PatientConfig {
  return {
    ...patient,
    organs: { ...patient.organs },
    allergies: [...patient.allergies],
    clothingProtection: {
      ...patient.clothingProtection,
      zones: { ...patient.clothingProtection.zones },
    },
  };
}

export function cloneDoses(doses: DoseEvent[]): DoseEvent[] {
  return doses.map((d) => ({ ...d }));
}

export function cloneScenario(scenario: SimScenario): SimScenario {
  return {
    ...scenario,
    patient: clonePatient(scenario.patient),
    doses: cloneDoses(scenario.doses),
  };
}
