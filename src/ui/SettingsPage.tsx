import { useEffect, useId, useState, type ReactNode } from 'react';
import {
  CONFLICT_SIGNALS,
  SCREENING_CONFIG_TEXT,
  SIGNAL_IDS,
  SIGNAL_LABELS,
} from '../core/config/index.ts';
import type { ScreeningConfig } from '../core/types.ts';
import type {
  ScreeningSettings,
  SettingsData,
  SettingsReader,
  ValidationSettings,
} from '../services/settings-reader.ts';
import { PersistenceStatusSection } from './CapabilityNotice.tsx';
import type { PersistenceMonitor } from '../services/platform/storage-persistence.ts';
import { copy } from './copy.ts';
import { RuleOutputLabel, SeverityLabel } from './labels.tsx';

// Settings page (task 13.4; design 6 and 12.4; ADS-6.3, ADS-6.4, ADS-6.6, ADS-6.7,
// INT-6.14, INT-7.2).
//
// The page only shows. It has no control that changes a setting, and the SettingsReader it
// uses never writes, so it works in a Writer_Tab and in a Read_Only_Tab. Values are the
// configuration's own field names and values, rendered as text. An invalid bundled
// configuration is never shown as in use; its problems are listed instead.

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : whole,
  );
}

type Loaded<T> = { status: 'loading' } | { status: 'loaded'; value: T } | { status: 'failed' };

const CELL = 'px-3 py-2 text-left align-top';
const WRAP = '[overflow-wrap:anywhere]';

function Num({ children }: { children: ReactNode }) {
  return <span className={`tabular-nums ${WRAP}`}>{children}</span>;
}

function ProblemBox({ heading, problems }: { heading: string; problems: readonly string[] }) {
  return (
    <div
      role="alert"
      className="mb-4 max-w-prose rounded-card border border-error-text/40 bg-error-bg px-4 py-3 text-error-text"
    >
      <p className="mb-2 font-medium">{heading}</p>
      <ul className="list-disc pl-5">
        {problems.map((problem, index) => (
          <li key={index} className={WRAP}>
            {problem}
          </li>
        ))}
      </ul>
    </div>
  );
}

function SettingsTable({
  caption,
  columns,
  rows,
}: {
  caption: string;
  columns: readonly string[];
  rows: readonly (readonly ReactNode[])[];
}) {
  return (
    <div
      role="region"
      aria-label={caption}
      tabIndex={0}
      className="mb-4 max-w-full overflow-x-auto rounded-card border border-slate-200 bg-white"
    >
      <table className="min-w-full border-collapse text-sm">
        <caption className="px-3 py-2 text-left font-semibold">{caption}</caption>
        <thead className="bg-slate-100">
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col" className={CELL}>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="border-t border-slate-200">
              {row.map((cell, cellIndex) =>
                cellIndex === 0 ? (
                  <th key={cellIndex} scope="row" className={`${CELL} font-normal ${WRAP}`}>
                    {cell}
                  </th>
                ) : (
                  <td key={cellIndex} className={`${CELL} ${WRAP}`}>
                    {cell}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Section({
  heading,
  children,
  label,
}: {
  heading: string;
  children: ReactNode;
  label?: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="mb-8">
      <h3 id={id} className="mb-2 flex flex-wrap items-center gap-2 text-lg font-semibold">
        {heading} {label}
      </h3>
      {children}
    </section>
  );
}

export function SettingsPage({
  reader,
  persistence = null,
}: {
  reader: SettingsReader | null;
  persistence?: PersistenceMonitor | null;
}) {
  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold">{copy.navSettings}</h1>
      <p className="mb-4 max-w-prose rounded-card border-2 border-warning-text bg-warning-bg px-4 py-3 text-lg font-semibold text-warning-text">
        {copy.settingsDefaultsStatement}
      </p>
      <p className="mb-2 max-w-prose">{copy.settingsIntro}</p>
      <p className="mb-6 max-w-prose">{copy.settingsLimits}</p>
      <PersistenceStatusSection monitor={persistence} />
      {reader === null ? (
        <p
          role="alert"
          className="max-w-prose rounded-card border border-error-text/40 bg-error-bg px-4 py-3 font-medium text-error-text"
        >
          {copy.settingsUnavailable}
        </p>
      ) : (
        <SettingsLoader reader={reader} />
      )}
    </>
  );
}

function SettingsLoader({ reader }: { reader: SettingsReader }) {
  const [state, setState] = useState<Loaded<SettingsData>>({ status: 'loading' });
  useEffect(() => {
    let active = true;
    Promise.resolve()
      .then(() => reader.readSettings())
      .then(
        (value) => {
          if (active) setState({ status: 'loaded', value });
        },
        () => {
          // The error is not shown or kept: it could contain stored content.
          if (active) setState({ status: 'failed' });
        },
      );
    return () => {
      active = false;
    };
  }, [reader]);
  if (state.status === 'loading') return <p aria-busy="true">{copy.settingsLoading}</p>;
  if (state.status === 'failed') {
    return (
      <p
        role="alert"
        className="max-w-prose rounded-card border border-error-text/40 bg-error-bg px-4 py-3 font-medium text-error-text"
      >
        {copy.settingsReadFailed}
      </p>
    );
  }
  return (
    <>
      <ScreeningSection screening={state.value.screening} />
      <ValidationSection validation={state.value.validation} />
    </>
  );
}

function StatusMessage({ screening }: { screening: ScreeningSettings }) {
  const { bundled, inUse } = screening;
  if (bundled.valid && inUse !== null) {
    return (
      <p role="status" className="mb-4 max-w-prose font-medium">
        {fill(copy.settingsStatusBundledInUse, { version: inUse.version })}
      </p>
    );
  }
  const problems = bundled.valid ? [] : bundled.problems;
  if (inUse !== null) {
    return (
      <>
        <p role="status" className="mb-2 max-w-prose font-medium">
          {fill(copy.settingsStatusLastValidKept, { version: inUse.version })}
        </p>
        <ProblemBox heading={copy.settingsProblemsHeading} problems={problems} />
      </>
    );
  }
  return (
    <>
      <p role="alert" className="mb-2 max-w-prose font-semibold">
        {screening.storeReadable
          ? copy.settingsStatusUnavailable
          : copy.settingsStatusUnavailableUnreadable}
      </p>
      <ProblemBox heading={copy.settingsProblemsHeading} problems={problems} />
    </>
  );
}

function ScreeningSection({ screening }: { screening: ScreeningSettings }) {
  const id = useId();
  const { bundled, inUse } = screening;
  return (
    <section aria-labelledby={id} className="mb-10">
      <h2 id={id} className="mb-3 flex flex-wrap items-center gap-2 text-xl font-semibold">
        {copy.settingsScreeningHeading} <RuleOutputLabel />
      </h2>
      <Section heading={copy.settingsIdentityHeading}>
        <StatusMessage screening={screening} />
        {screening.skippedStoredConfigurations > 0 && (
          <p className="mb-4 max-w-prose">
            {fill(copy.settingsSkippedStored, { count: screening.skippedStoredConfigurations })}
          </p>
        )}
        <SettingsTable
          caption={copy.settingsIdentityCaption}
          columns={[copy.settingsColumnSettingName, copy.settingsColumnValue]}
          rows={[
            [
              copy.settingsRowVersionInUse,
              inUse === null ? copy.settingsNoneInUse : <Num>{inUse.version}</Num>,
            ],
            ...(inUse === null
              ? []
              : [
                  [copy.settingsRowLabel, inUse.config.label],
                  [copy.settingsRowSchemaVersion, <Num>{inUse.config.schemaVersion}</Num>],
                  [
                    copy.settingsRowSource,
                    inUse.source === 'bundled'
                      ? copy.settingsSourceBundled
                      : copy.settingsSourceStored,
                  ],
                ]),
            [
              copy.settingsRowBundledStatus,
              bundled.valid ? copy.settingsBundledValid : copy.settingsBundledInvalid,
            ],
            [
              copy.settingsRowBundledVersion,
              bundled.valid ? <Num>{bundled.version}</Num> : copy.settingsNoneInUse,
            ],
            [
              copy.settingsRowLastStored,
              screening.lastValidStoredVersion === null ? (
                copy.settingsNoneStored
              ) : (
                <Num>{screening.lastValidStoredVersion}</Num>
              ),
            ],
          ]}
        />
        <p className="max-w-prose text-sm">{SCREENING_CONFIG_TEXT.valueLabel}.</p>
        <p className="max-w-prose text-sm">{SCREENING_CONFIG_TEXT.notCalibrated}</p>
        <p className="max-w-prose text-sm">{SCREENING_CONFIG_TEXT.notIdentity}</p>
      </Section>
      {inUse !== null && (
        <>
          {inUse.source === 'last-valid-stored' && (
            <p className="mb-4 max-w-prose font-medium">
              {fill(copy.settingsValuesFromStored, { version: inUse.version })}
            </p>
          )}
          <ConfigTables config={inUse.config} />
        </>
      )}
    </section>
  );
}

function ConfigTables({ config }: { config: ScreeningConfig }) {
  const total = SIGNAL_IDS.reduce((sum, id) => sum + config.signals[id].weight, 0);
  const bandLabel = (bandId: string): string => {
    const band = config.bands.find((entry) => entry.id === bandId);
    return band === undefined ? bandId : `${band.label} (${band.id})`;
  };
  const toleranceSignals = SIGNAL_IDS.filter(
    (id) => config.signals[id].toleranceDays !== undefined,
  );
  const creditSignals = SIGNAL_IDS.filter(
    (id) => config.signals[id].approximateCredit !== undefined,
  );
  const thresholdSignals = SIGNAL_IDS.filter(
    (id) => config.signals[id].approximateThreshold !== undefined,
  );
  return (
    <>
      <Section heading={copy.settingsWeightsHeading}>
        <SettingsTable
          caption={copy.settingsWeightsCaption}
          columns={[
            copy.settingsColumnSignal,
            copy.settingsColumnSettingName,
            copy.settingsColumnValue,
            copy.settingsColumnUnit,
          ]}
          rows={SIGNAL_IDS.map((id) => [
            SIGNAL_LABELS[id],
            `signals.${id}.weight`,
            <Num>{config.signals[id].weight}</Num>,
            copy.settingsUnitPoints,
          ])}
        />
        <p className="max-w-prose text-sm">{fill(copy.settingsWeightsTotal, { total })}</p>
      </Section>
      <Section heading={copy.settingsPenaltiesHeading}>
        <SettingsTable
          caption={copy.settingsPenaltiesCaption}
          columns={[
            copy.settingsColumnSignal,
            copy.settingsColumnSettingName,
            copy.settingsColumnValue,
            copy.settingsColumnUnit,
            copy.settingsColumnConflictDays,
          ]}
          rows={CONFLICT_SIGNALS.map((id) => {
            const entry = config.signals[id];
            const days = entry.conflictDays;
            return [
              SIGNAL_LABELS[id],
              `signals.${id}.conflictPenalty`,
              <Num>{entry.conflictPenalty}</Num>,
              copy.settingsUnitPoints,
              id !== 'onsetDate'
                ? '-'
                : days === null || days === undefined
                  ? copy.settingsConflictDaysOff
                  : fill(copy.settingsConflictDaysValue, { days }),
            ];
          })}
        />
      </Section>
      <Section heading={copy.settingsThresholdsHeading}>
        <SettingsTable
          caption={copy.settingsThresholdsCaption}
          columns={[
            copy.settingsColumnSettingName,
            copy.settingsColumnValue,
            copy.settingsColumnUnit,
            copy.settingsColumnMeaning,
          ]}
          rows={[
            ...thresholdSignals.map((id) => [
              `signals.${id}.approximateThreshold`,
              <Num>{config.signals[id].approximateThreshold}</Num>,
              copy.settingsUnitFraction,
              `${copy.settingsThresholdApproximate}: ${SIGNAL_LABELS[id]}`,
            ]),
            [
              'narrativeThreshold',
              <Num>{config.narrativeThreshold}</Num>,
              copy.settingsUnitFraction,
              copy.settingsThresholdNarrative,
            ],
            ...creditSignals.map((id) => [
              `signals.${id}.approximateCredit`,
              <Num>{config.signals[id].approximateCredit}</Num>,
              copy.settingsUnitFraction,
              `${copy.settingsCredit}: ${SIGNAL_LABELS[id]}`,
            ]),
            [
              'reportingThreshold',
              <Num>{config.reportingThreshold}</Num>,
              copy.settingsUnitPoints,
              `${copy.settingsReportingThreshold}. ${copy.settingsReportingThresholdMeaning}`,
            ],
            [
              'minEvidenceCoverage',
              <Num>{config.minEvidenceCoverage}</Num>,
              copy.settingsUnitPoints,
              `${copy.settingsMinEvidence}. ${copy.settingsMinEvidenceMeaning}`,
            ],
            [
              'recordLimit',
              <Num>{config.recordLimit}</Num>,
              copy.settingsUnitRecords,
              `${copy.settingsRecordLimit}. ${copy.settingsRecordLimitMeaning}`,
            ],
            [
              'adjacentAgeGroups',
              config.adjacentAgeGroups,
              '-',
              `${copy.settingsAdjacentAgeGroups}: ${
                config.adjacentAgeGroups === 'approximate'
                  ? copy.settingsAdjacentApproximate
                  : copy.settingsAdjacentNoMatch
              }`,
            ],
          ]}
        />
      </Section>
      <Section heading={copy.settingsBandsHeading}>
        <p className="mb-2 max-w-prose text-sm">{copy.settingsBandsNote}</p>
        <SettingsTable
          caption={copy.settingsBandsCaption}
          columns={[
            copy.settingsColumnBandId,
            copy.settingsColumnBandLabel,
            copy.settingsColumnMinScore,
          ]}
          rows={config.bands.map((band) => [band.id, band.label, <Num>{band.minScore}</Num>])}
        />
      </Section>
      <Section heading={copy.settingsDatesAgesHeading}>
        <SettingsTable
          caption={copy.settingsTolerancesCaption}
          columns={[
            copy.settingsColumnSignal,
            copy.settingsColumnSettingName,
            copy.settingsColumnTolerance,
            copy.settingsColumnUnit,
          ]}
          rows={toleranceSignals.map((id) => [
            SIGNAL_LABELS[id],
            `signals.${id}.toleranceDays`,
            <Num>{config.signals[id].toleranceDays}</Num>,
            copy.settingsUnitDays,
          ])}
        />
        <SettingsTable
          caption={copy.settingsAgeGroupsCaption}
          columns={[
            copy.settingsColumnAgeId,
            copy.settingsColumnAgeLabel,
            copy.settingsColumnMinYears,
            copy.settingsColumnMaxYears,
          ]}
          rows={config.ageGroups.map((group) => [
            group.id,
            group.label,
            <Num>{group.minYears}</Num>,
            group.maxYearsExclusive === null ? (
              copy.settingsNoUpperBound
            ) : (
              <Num>{group.maxYearsExclusive}</Num>
            ),
          ])}
        />
      </Section>
      <Section heading={copy.settingsCriticalHeading}>
        <p className="mb-2 max-w-prose text-sm">{copy.settingsCriticalNote}</p>
        {config.criticalConflictRules.length === 0 ? (
          <p>{copy.settingsCriticalNone}</p>
        ) : (
          <SettingsTable
            caption={copy.settingsCriticalCaption}
            columns={[copy.settingsColumnSignal, copy.settingsColumnCapBand]}
            rows={config.criticalConflictRules.map((rule) => [
              `${SIGNAL_LABELS[rule.signal]} (${rule.signal})`,
              bandLabel(rule.capBand),
            ])}
          />
        )}
      </Section>
    </>
  );
}

function ValidationSection({ validation }: { validation: ValidationSettings }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="mb-10">
      <h2 id={id} className="mb-3 flex flex-wrap items-center gap-2 text-xl font-semibold">
        {copy.settingsValidationHeading} <RuleOutputLabel />
      </h2>
      <p className="mb-3 max-w-prose">{copy.settingsValidationSeparate}</p>
      <Section heading={copy.settingsValidationSeverityHeading}>
        {!validation.ok ? (
          <ProblemBox heading={copy.settingsValidationUnavailable} problems={validation.problems} />
        ) : (
          <>
            <p className="mb-2 max-w-prose text-sm">
              {fill(copy.settingsValidationConfiguration, {
                label: validation.file.label,
                status: validation.file.approvalStatus,
              })}
            </p>
            <p className="mb-2 max-w-prose text-sm">{validation.file.notice}</p>
            <p className="mb-3 text-sm">
              {copy.settingsValidationIdLabel}: <Num>{validation.severityConfigurationId}</Num>
            </p>
            <SettingsTable
              caption={copy.settingsValidationCaption}
              columns={[copy.settingsValidationColumnRule, copy.settingsValidationColumnSeverity]}
              rows={validation.file.rules.map((rule) => [
                rule.id,
                <SeverityLabel key={rule.id} severity={rule.severity} />,
              ])}
            />
            <p className="mb-1 font-medium">{copy.settingsValidationMipHeading}</p>
            <p className={`mb-2 max-w-prose text-sm ${WRAP}`}>
              {validation.file.minimumInformationProfile.join(', ')}
            </p>
          </>
        )}
      </Section>
    </section>
  );
}
