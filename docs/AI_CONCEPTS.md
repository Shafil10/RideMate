# CSE440 concepts in RideMate

Where each CSE440 topic appears in the app, and the file that implements it. Topics not used are listed at the end with the reason.

## Expert systems and uncertainty

| Topic | Where it's used in the app | Code |
| --- | --- | --- |
| Rule-based expert system | **Trust badge** on ride cards ("Trusted driver", "Good standing", "Use caution"); tap it to see the rules that fired | `server/src/ai/expertSystem.ts`, `server/src/ai/trustAdvisor.ts` |
| Inference process: forward chaining | The trust badge: from a driver's facts (ratings, rides, cancellations, vehicle) to the conclusion `trustworthy` | `forwardChain()` |
| Backward chaining | Explaining trust: starts from the goal `trustworthy` and works back through the rules that conclude it | `backwardChain()`, `explainTrust()` |
| Conflict resolution | When several rules are ready to fire, the most specific one goes first, then higher priority, then rule order; each rule fires at most once | `resolveConflicts()` |
| Certainty factors | Every fact and rule carries a CF; rules with the same conclusion combine with the MYCIN formula. The badge shows "92% sure" | `combineCF()` |
| Bayesian reasoning | A driver's chance of completing a ride is a Beta(3, 1) posterior from their completed and cancelled rides | `completionChance()` |
| Rule-based helpline (first version) | The keyword chatbot used when the AI model is unavailable: IF the message contains keywords THEN reply; the first matching rule wins | `server/src/chatbot/engine.ts` |
| Fuzzy sets and fuzzy logic | **"% match"** on search results: walking distance, timing, price and rating are fuzzy sets. A Mamdani system with 11 rules and centroid defuzzification produces the score | `server/src/ai/fuzzy.ts`, used by `server/src/ai/rideInsights.ts` |

## Search, optimisation and learning

| Topic | Where it's used in the app | Code |
| --- | --- | --- |
| Travelling salesman problem | **AI stop order** on the driver's trip screen. It is the shortest route through every pickup and drop-off, from the ride's start to its end, with each passenger picked up before being dropped off | `server/src/ai/stopPlanner.ts` |
| Uninformed search: UCS | Solves the stop order exactly. A state is (current stop, set of stops done); the step cost is road km | `server/src/ai/search.ts` |
| BFS, DFS, DLS, IDS | Run on the same problem for comparison. "How this was planned" on the stop-order card shows each one's route length and nodes expanded | `server/src/ai/search.ts` |
| Genetic algorithm | Solves the stop order for large trips (more than 12 stops), and runs on every trip for comparison. Uses permutation chromosomes, fitness 1/(1 + km), tournament selection, order crossover, swap mutation, a precedence repair step and elitism | `server/src/ai/genetic.ts` |
| Machine learning: decision tree | **"Your usual trip now"** on the passenger home screen. An ID3 tree learns entropy and information-gain splits on day type (weekday or weekend; Friday and Saturday are the weekend) and time of day from the passenger's past bookings | `server/src/ai/decisionTree.ts` |
| Neural networks | The helpline chatbot, the AI journey guide and the ride reasons use a large language model (a transformer neural network) hosted by Groq. We call it through an API; we did not train it | `server/src/lib/groq.ts` |

## Agents

| Topic | Where it shows up |
| --- | --- |
| Agents and intelligent agents | The helpline chatbot is an agent. It perceives the user's message and replies; the journey guide perceives a trip and acts by marking landmarks and writing tips |
| Agent types | The keyword chatbot is a **simple reflex agent** (condition-action rules, no memory). Ride matching is a **utility-based agent** (it ranks rides by the fuzzy match score). The stop planner is a **goal-based agent** (it searches for a sequence of actions that reaches the goal state) |
| Rationality | Each agent picks the action that maximises its performance measure given what it knows. For example, the stop planner minimises total km |
| PEAS for ride matching | **Performance:** short walks, on-time departure, fair price, trusted driver · **Environment:** rides on offer, Dhaka roads · **Actuators:** ranked results with reasons · **Sensors:** search form, ride data, ratings |
| Task environment of ride matching | Partially observable, stochastic (traffic, cancellations), episodic (each search), dynamic, continuous, multi-agent (drivers and passengers) |

## Topics not used, and why

- **Minimax and α-β pruning:** RideMate has no turn-based game between opponents. Fare offers are a negotiation, but they are not adversarial in the zero-sum sense minimax assumes.
- **CSP (map colouring, cryptarithmetic):** no feature has that shape today. Assigning many waiting passengers to many drivers under seat and time limits could be modelled as a CSP; that is a possible next step.
- **LISP and PROLOG:** the app is written in TypeScript. The expert system implements the same production-rule and chaining ideas that PROLOG provides natively.

## Tests

`server/tests/aiConcepts.test.ts` checks each technique. It covers:

- CF combination, conflict resolution, and forward and backward chaining giving the same answer.
- Bayesian estimates and the trust levels they produce.
- Fuzzy membership and match scores.
- BFS against UCS on a weighted graph, and DFS, DLS and IDS behaviour.
- The stop planner beating booking order, with UCS never beaten by the other algorithms.
- The GA respecting pickup-before-drop-off.
- ID3 entropy and information gain, and the commute prediction.
