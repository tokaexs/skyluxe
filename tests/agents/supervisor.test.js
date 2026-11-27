const { executePlan, validatePlan } = require('../../agents/core/supervisor');

const step = (id, dependsOn = []) => ({ id, agent: 'test_agent', tool: `tool_${id}`, dependsOn });

describe('dependency-aware supervisor planner', () => {
  test('executes dependent agents sequentially and passes structured results', async () => {
    const order = [];
    const plan = await executePlan({
      steps: [step('discover'), step('recommend', ['discover'])],
      dispatch: async (task, dependencies) => {
        order.push(task.id);
        if (task.id === 'recommend') expect(dependencies.discover).toEqual({ aircraftIds: ['a1'] });
        return task.id === 'discover' ? { aircraftIds: ['a1'] } : { selected: 'a1' };
      }
    });
    expect(order).toEqual(['discover', 'recommend']);
    expect(plan.steps.map(item => item.status)).toEqual(['completed', 'completed']);
    expect(plan.steps[1].result).toEqual({ selected: 'a1' });
  });

  test('runs independent read steps in parallel', async () => {
    const starts = [];
    let release;
    const barrier = new Promise(resolve => { release = resolve; });
    const running = executePlan({
      steps: [step('fleet'), step('route')],
      dispatch: async task => { starts.push(task.id); if (starts.length === 2) release(); await barrier; return task.id; }
    });
    const plan = await running;
    expect(starts.sort()).toEqual(['fleet', 'route']);
    expect(plan.failed).toBe(false);
  });

  test('continues independent work after failure and skips dependent steps', async () => {
    const called = [];
    const plan = await executePlan({
      steps: [step('bad'), step('dependent', ['bad']), step('independent')],
      dispatch: async task => { called.push(task.id); if (task.id === 'bad') throw new Error('provider secret'); return task.id; }
    });
    expect(called.sort()).toEqual(['bad', 'independent']);
    expect(plan.steps.map(item => item.status)).toEqual(['failed', 'skipped', 'completed']);
    expect(plan.steps[0].error).toBe('step_failed');
    expect(plan.failed).toBe(true);
  });

  test('rejects duplicate ids and unknown dependencies', () => {
    expect(() => validatePlan([step('same'), step('same')])).toThrow(/invalid or duplicate/);
    expect(() => validatePlan([step('one', ['missing'])])).toThrow(/Unknown dependency/);
  });
});
