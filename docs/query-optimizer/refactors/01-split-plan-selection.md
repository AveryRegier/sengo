# Refactor 1: split plan selection from execution

Goal: separate deciding a safe plan from executing it.

## Deliver

Extract the large S3 candidate-plan selection method into focused units:

- hint validation and resolution;
- safe candidate discovery;
- ranking;
- AND/OR plan composition;
- plan execution.

## Guardrails

- preserve current S3 costs and candidate proof;
- do not change hint priority or exact-window rules;
- no new candidate types;
- explain must serialize the same winning plan.

## Checks

- selection code contains no document/index iteration execution;
- execution code receives an already-resolved plan;
- focused tests cover the moved decision boundaries;
- optimizer report and full validation are unchanged.

Stop for independent review. Do not start Refactor 2 in same change.
