import React from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
    Box, Typography, CircularProgress, Stack,
    Button, Chip, Card, CardContent, Divider, Grid, Alert
} from '@mui/material';
import PageContainer from 'src/components/container/PageContainer';
import DashboardCard from '../../components/shared/DashboardCard';
import { useGetSubmissionByIdQuery } from 'src/slices/examApiSlice';
import { IconArrowLeft, IconCheck, IconX, IconClock } from '@tabler/icons-react';
import { roundMarks } from 'src/utils/negativeMarking';
import {
    getSubmissionResult, getAnswerStatus, getSelectedOptionIds, findAnswerForQuestion,
    formatScore, ANSWER_STATUS_LABEL,
} from 'src/utils/examResult';

const StudentSubmissionDetail = () => {
    const { submissionId } = useParams();
    const navigate = useNavigate();

    const { data: detail, isLoading, isError, error } = useGetSubmissionByIdQuery(submissionId, {
        skip: !submissionId
    });

    if (isLoading) return <Box display="flex" justifyContent="center" py={8}><CircularProgress /></Box>;

    if (isError || !detail) {
        return (
            <PageContainer title="Submission Details" description="View submission details">
                <Typography color="error" textAlign="center">
                    {error?.data?.message || "Failed to load submission details. Note: results may be hidden."}
                </Typography>
            </PageContainer>
        );
    }

    const { examId: exam, answers = [], submittedAt } = detail;
    // The server sends only this student's questions, in the order they saw them. The answer key
    // (isCorrect / correctAnswerText) is included only after the exam's end date.
    const questions = exam?.questions || [];
    const answerKeyVisible = detail.answerKeyVisible !== false;
    const answerKeyDate = detail.answerKeyAvailableAt ? new Date(detail.answerKeyAvailableAt).toLocaleString() : null;

    // Match by questionId — questionIndex is the student's shuffled position, not the bank position.
    const getStudentAnswer = (questionId) => findAnswerForQuestion(answers, questionId);

    const { score, totalMarks, percentage, passed: isPassed, passingPercentage, pendingReviewCount } = getSubmissionResult(detail);
    const STATUS_CHIP = {
        correct: { color: 'success', icon: <IconCheck size={16} /> },
        incorrect: { color: 'error', icon: <IconX size={16} /> },
        pending: { color: 'warning', icon: <IconClock size={16} /> },
    };
    const STATUS_BORDER = {
        correct: { border: 'rgba(0,212,170,0.5)', bg: 'rgba(0,212,170,0.02)' },
        incorrect: { border: 'rgba(255,107,107,0.5)', bg: 'rgba(255,107,107,0.02)' },
        pending: { border: 'rgba(245,158,11,0.5)', bg: 'rgba(245,158,11,0.03)' },
    };

    return (
        <PageContainer title="Exam Review" description="Review your exam submission">
            <Box mb={3}>
                <Button startIcon={<IconArrowLeft />} onClick={() => navigate(-1)} variant="text">
                    Back to My Results
                </Button>
            </Box>

            <DashboardCard title="Exam Review Report">
                <Box bgcolor="rgba(108,99,255,0.05)" p={3} borderRadius={3} mb={4}>
                    <Grid container spacing={3}>
                        <Grid item xs={12} md={6}>
                            <Typography variant="h4" fontWeight={800}>{exam?.examName || 'Exam'}</Typography>
                            <Typography variant="body2" color="text.secondary" mt={1}>
                                Submitted on: {new Date(submittedAt).toLocaleString()}
                            </Typography>
                        </Grid>
                        <Grid item xs={12} md={6} display="flex" justifyContent="flex-end" alignItems="center">
                            <Stack alignItems="flex-end" spacing={1}>
                                <Typography variant="h5" fontWeight={700}>
                                    Score: <Box component="span" color="#6C63FF">{formatScore(score)} / {totalMarks}</Box>
                                </Typography>
                                <Stack direction="row" spacing={1} alignItems="center">
                                    <Chip label={`${percentage}%`} color={isPassed ? 'success' : 'error'} size="small" sx={{ fontWeight: 700 }} />
                                    <Chip label={isPassed ? "PASSED" : "FAILED"} color={isPassed ? 'success' : 'error'} size="small" variant="outlined" sx={{ fontWeight: 700 }} />
                                </Stack>
                                <Typography variant="caption" color="text.secondary">
                                    Pass mark: {passingPercentage}%
                                    {pendingReviewCount > 0 && ` · ${pendingReviewCount} answer(s) awaiting teacher review`}
                                </Typography>
                            </Stack>
                        </Grid>
                    </Grid>
                </Box>

                <Typography variant="h5" fontWeight={700} mb={3}>Question Breakdown</Typography>

                {!answerKeyVisible && (
                    <Alert severity="info" sx={{ mb: 3 }}>
                        Correct answers will be shown after the exam ends{answerKeyDate ? ` (${answerKeyDate})` : ''}.
                        Until then you can see your own answers and whether each one was right or wrong.
                    </Alert>
                )}

                <Stack spacing={4}>
                    {questions
                        .map((q, originalIdx) => ({ q, originalIdx, sAns: getStudentAnswer(q._id) }))
                        // Only questions this student actually answered (same as before).
                        .filter(({ sAns }) => getAnswerStatus(sAns) !== 'unattempted')
                        .map(({ q, originalIdx, sAns }) => {
                            // Stored server verdict — never re-graded on the client.
                            const status = getAnswerStatus(sAns);
                            const chip = STATUS_CHIP[status];
                            const border = STATUS_BORDER[status];
                            const selectedIds = getSelectedOptionIds(sAns);
                            const marks = roundMarks(sAns?.marksAwarded);

                            return (
                                <Card key={q._id || originalIdx} variant="outlined" sx={{
                                    borderColor: border.border,
                                    bgcolor: border.bg
                                }}>
                                    <CardContent>
                                        <Stack direction="row" justifyContent="space-between" mb={2}>
                                            <Typography variant="subtitle1" fontWeight={700}>
                                                Question {Number.isInteger(sAns?.questionIndex) ? sAns.questionIndex + 1 : originalIdx + 1}
                                            </Typography>
                                            <Stack direction="row" spacing={1} alignItems="center">
                                                {sAns?.maxMarks !== undefined && (
                                                    <Typography variant="caption" color="text.secondary" fontWeight={700}>
                                                        {marks > 0 ? '+' : ''}{marks} / {sAns.maxMarks}
                                                    </Typography>
                                                )}
                                                <Chip
                                                    icon={chip.icon}
                                                    label={ANSWER_STATUS_LABEL[status]}
                                                    size="small"
                                                    color={chip.color}
                                                    variant="filled"
                                                />
                                            </Stack>
                                        </Stack>

                                        <Typography variant="body1" mb={3} fontSize="1.05rem">{q.question}</Typography>

                                        <Divider sx={{ mb: 2 }} />

                                        {q.type !== 'subjective' ? (
                                            <Stack spacing={1.5}>
                                                {q.options && q.options.map((opt) => {
                                                    const isStudentChoice = selectedIds.includes(String(opt._id));
                                                    const isActualCorrect = opt.isCorrect === true || opt.isCorrect === 'true';

                                                    let bgColor = '#f9f9f9';
                                                    let borderColor = '#e0e0e0';

                                                    // Before the end date there is no key: colour the student's own
                                                    // choice by the server verdict instead.
                                                    const showGreen = answerKeyVisible ? isActualCorrect : isStudentChoice && status === 'correct';
                                                    const showRed = answerKeyVisible
                                                        ? isStudentChoice && !isActualCorrect
                                                        : isStudentChoice && status === 'incorrect';
                                                    if (showGreen) {
                                                        bgColor = 'rgba(0,212,170,0.1)';
                                                        borderColor = '#00D4AA';
                                                    } else if (showRed) {
                                                        bgColor = 'rgba(255,107,107,0.1)';
                                                        borderColor = '#FF6B6B';
                                                    }

                                                    return (
                                                        <Box key={opt._id || opt.optionText} sx={{
                                                            p: 1.5,
                                                            borderRadius: 2,
                                                            border: '1px solid',
                                                            borderColor: borderColor,
                                                            bgcolor: bgColor,
                                                            display: 'flex',
                                                            justifyContent: 'space-between'
                                                        }}>
                                                            <Typography>{opt.optionText}</Typography>
                                                            <Box display="flex" gap={1}>
                                                                {isStudentChoice && <Chip label="Your Answer" size="small" variant="outlined" />}
                                                                {isActualCorrect && <Chip label="Correct Answer" size="small" color="success" />}
                                                            </Box>
                                                        </Box>
                                                    )
                                                })}
                                            </Stack>
                                        ) : (
                                            <Box>
                                                <Typography variant="body2" color="text.secondary" mb={1}>Your Answer:</Typography>
                                                <Box p={2} mb={2} borderRadius={2} border="1px solid #eee" bgcolor="#f5f5f5">
                                                    <Typography>{sAns?.answerText || <Box component="span" fontStyle="italic" color="#999">Left blank</Box>}</Typography>
                                                </Box>

                                                {answerKeyVisible && (
                                                    <>
                                                        <Typography variant="body2" color="text.secondary" mb={1}>Expected Answer:</Typography>
                                                        <Box p={2} borderRadius={2} border="1px solid rgba(0,212,170,0.3)" bgcolor="rgba(0,212,170,0.05)">
                                                            <Typography>{q.correctAnswerText || 'N/A'}</Typography>
                                                        </Box>
                                                    </>
                                                )}
                                            </Box>
                                        )}
                                    </CardContent>
                                </Card>
                            )
                        })}
                </Stack>
            </DashboardCard>
        </PageContainer>
    );
};

export default StudentSubmissionDetail;
