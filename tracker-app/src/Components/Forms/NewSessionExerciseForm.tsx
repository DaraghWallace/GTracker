import { useState, type Dispatch, type SetStateAction } from "react";
import type { sessionExercise, exercise } from "../../Helpers/customTypes";
import { createSessionExercise } from "../../Helpers/APIfunctions";
import NseSetFormEle from "../Elements/NseFormSetEle";

import { FaPlus, FaPen, FaCheck, FaMinus, FaXmark } from "react-icons/fa6";
import Loading from "../Elements/Loading";

import "../../CSS/form.css"

type Props = {
  sessionId: string;
  exercises: exercise[];
  sessionExercises: sessionExercise[];
  setSessionExercises: Dispatch<SetStateAction<sessionExercise[]>>;
  setNewSetFormOpen: Dispatch<SetStateAction<boolean>>
  sessionSets: sessionExercise[]
}

/*
  NewSessionExerciseForm
    handleSubmit: validates that every set row has been completed, then
    creates the session exercise via the API and adds it into local state.
    incrementSets/decrementSets: grow/shrink the set rows, keeping setArr
    in sync so a removed row's leftover value can't sneak into the submission.
*/

export default function NewSessionExerciseForm({ sessionId, exercises, sessionExercises, setSessionExercises, setNewSetFormOpen, sessionSets }: Props) {
  const [selectedExercise, setSelectedExercise] = useState<exercise | null>(null);
  const [searchExercise, setSearchExercise] = useState("");
  const [numOfSets, setNumOfSets] = useState(0);
  const [setArr, setSetArr] = useState<string[]>([]);
  const [toFailure, setToFailure] = useState(false);
  const [message, setMessage] = useState("");

  const [awaiting, setAwaiting] = useState(false);

  function incrementSets() {
    setNumOfSets(prev => prev + 1);
  }

  function decrementSets() {
    const removedIndex = numOfSets - 1;
    setNumOfSets(prev => prev - 1);
    setSetArr(prev => prev.slice(0, removedIndex));
  }

  async function handleSubmit() {
    if (!selectedExercise) return setMessage("Select an exercise.");
    if (!numOfSets) return setMessage("Enter Set(s).");

    const allSetsCompleted = setArr.length === numOfSets && setArr.every(Boolean);
    if (!allSetsCompleted) return setMessage("Complete all sets.");

    const setArrString = setArr.toString()

    const newSessionExercise: sessionExercise = {
      sessionExerciseId: crypto.randomUUID(),
      sessionId: sessionId,
      exerciseIndex: sessionSets.length + 1,
      exerciseId: selectedExercise.exerciseId,
      toFailure: toFailure,
      sets: setArrString, // e.g "Wt(reps),25(10),27(8)"
    };

    setAwaiting(true)

    try {
      await createSessionExercise(newSessionExercise);
      setMessage("Set created!");
      setNewSetFormOpen(false)

      setSessionExercises(prev => [...prev, newSessionExercise]);

      setAwaiting(false)
    } catch (e: unknown) {
      setMessage(e instanceof Error ? e.message : "Something went wrong");
      setAwaiting(false)
    }
  }

  const fltdExercises: exercise[] = exercises.filter(obj => obj.name.toLowerCase().includes(searchExercise.toLowerCase()))

  return (
    <div className="form">
      <div className="f_panel">
        <div className="thick_text">
          {!selectedExercise && "New "}Exercise: {selectedExercise && selectedExercise.name}
          {selectedExercise && <button aria-label="Change exercise" onClick={() => setSelectedExercise(null)}><FaPen /></button>}
        </div>

        {selectedExercise?.group != "Cardio" &&
          <div className="thick_text">{selectedExercise && `PR: ${displayPR(selectedExercise, sessionExercises)}kgs`}</div>
        }

        {!selectedExercise && ( //Exercise Select
          <div className="f_p_exercises" >
            <div className="f_p_e_header">
              <input type="text" placeholder="Search Exercise" onChange={(e)=>setSearchExercise(e.target.value)}/>
              {/* <button><FaMagnifyingGlass/></button> */}
            </div>


            {[...new Set(fltdExercises.map(e => e.group))].map(group => (
              <div key={group}>
                <div className="f_p_e_header">{group}:</div>
                <div className="f_e_cont">
                  {fltdExercises.filter(e => e.group === group).map(exercise => (
                    <button className="f_e_button" key={exercise.exerciseId} onClick={() => setSelectedExercise(exercise)}>
                      {exercise.name}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="f_p_row_snug">
          <div className="thick_text">Sets: {numOfSets}</div>
          <button aria-label="Add set" onClick={incrementSets}><FaPlus /></button>
          {numOfSets >= 1 && <button aria-label="Remove set" onClick={decrementSets}><FaMinus /></button>}
        </div>

        {selectedExercise?.group == "Cardio" ? 
          <div className="f_p_sets">
            <div className="sets">
              <div className="set_field_wide">Time (hh:mm:ss)</div>
              <div className="set_field">Distance (km)</div>
              <div className="set_field">RPE (1-10)</div>
              <div className="set_field">Weight (Kgs)</div>
              <div className="set_field">Done?</div>
            </div>

            {renderSetRows(numOfSets, setArr, setSetArr, selectedExercise)}

            <div className="f_p_row_mid">
              <div className="bold_text">To failure?</div>
              <input
                type="checkbox"
                aria-label="To failure"
                checked={toFailure}
                onChange={e => setToFailure(e.target.checked)}
              />
            </div>
          </div> :
            selectedExercise?.ppl == "Hold" ?
              <div className="f_p_sets">
                <div className="sets">
                  <div className="set_field_wide">Time (hh:mm:ss)</div>
                  <div className="set_field">Added Weight (Kgs)</div>
                  <div className="set_field">Done?</div>
                </div>

                {renderSetRows(numOfSets, setArr, setSetArr, selectedExercise)}

                <div className="f_p_row_mid">
                  <div className="bold_text">To failure?</div>
                  <input
                    type="checkbox"
                    aria-label="To failure"
                    checked={toFailure}
                    onChange={e => setToFailure(e.target.checked)}
                  />
                </div>

              </div>:
              selectedExercise &&
                <div className="f_p_sets">
                  <div className="sets">
                    <div className="set_field">Weight</div>
                    <div className="set_field">Reps</div>
                    <div className="set_field">Done?</div>
                  </div>

                  {renderSetRows(numOfSets, setArr, setSetArr, selectedExercise)}

                  <div className="f_p_row_mid">
                    <div className="bold_text">To failure?</div>
                    <input
                      type="checkbox"
                      aria-label="To failure"
                      checked={toFailure}
                      onChange={e => setToFailure(e.target.checked)}
                    />
                  </div>
                </div>
          }

          {message && <div className="thick_text">{message}</div>}

          <div className="f_p_row_c">
            <button aria-label="Create exercise" onClick={handleSubmit}><FaCheck /></button>
            <button aria-label="Cancel" onClick={() => setNewSetFormOpen(false)}><FaXmark /></button>
          </div>        


        {awaiting && <Loading message={"Creating Set"} />}
      </div>
    </div>
  );
}

function renderSetRows(numOfSets: number, setArr: string[], setSetArr: Dispatch<SetStateAction<string[]>>, exercise: exercise | undefined) {
  return Array.from({ length: numOfSets }, (_, i) => (
    <NseSetFormEle key={i} index={i} setArr={setArr} setSetArr={setSetArr} exercise={exercise} />
  ));
}

function displayPR(selectedExercise: exercise, sessionExercises: sessionExercise[]): number  {
  let bestOfArr: number[] = []
  
  sessionExercises.map(seshEx => {if (seshEx.exerciseId == selectedExercise.exerciseId) {
    let tempSets = seshEx.sets.split(",")
    tempSets.forEach(tSet => { bestOfArr.push(Number(tSet.split('x')[0]))});
  } })  

  return Math.max(...bestOfArr)
}

