import {
  STARTER_DEFAULT_OUTPUT,
  STARTER_HEAVY_OUTPUT,
  STARTER_INPUT_MODELS,
  STARTER_MODELS,
  STARTER_OUTPUT_MODELS,
  STARTER_OUTPUT_ROUTING,
  STARTER_PLAN,
  pickOutputModel,
  type StarterModel
} from './starterPlan.js';

export type StarterInputTask = 'vision' | 'indexing' | 'routing' | 'context';

export interface RoutedModelDecision {
  inputModel: StarterModel;
  outputModel: StarterModel;
  category: 'default' | 'heavy';
  routingRatio: typeof STARTER_OUTPUT_ROUTING;
}

const INPUT_MODEL_BY_TASK: Record<StarterInputTask, StarterModel> = {
  context: STARTER_INPUT_MODELS[0], // anthropic/claude-haiku-5.5
  vision: STARTER_INPUT_MODELS[1],  // qwen/qwen3.7-flash
  indexing: STARTER_INPUT_MODELS[2], // openai/gpt-6-luna
  routing: STARTER_INPUT_MODELS[0]
};

export function selectStarterInputModel(task: StarterInputTask = 'context'): StarterModel {
  return INPUT_MODEL_BY_TASK[task] ?? STARTER_INPUT_MODELS[0];
}

export function selectStarterModels(
  prompt: string,
  task: StarterInputTask = 'context'
): RoutedModelDecision {
  const outputModel = pickOutputModel(prompt);
  const category = outputModel.id === STARTER_HEAVY_OUTPUT.id ? 'heavy' : 'default';
  return {
    inputModel: selectStarterInputModel(task),
    outputModel,
    category,
    routingRatio: STARTER_OUTPUT_ROUTING
  };
}

export function isAllowedStarterModel(modelId: string): boolean {
  return STARTER_MODELS.some((m) => m.id === modelId);
}

export {
  STARTER_DEFAULT_OUTPUT,
  STARTER_HEAVY_OUTPUT,
  STARTER_INPUT_MODELS,
  STARTER_MODELS,
  STARTER_OUTPUT_MODELS,
  STARTER_OUTPUT_ROUTING,
  STARTER_PLAN
};
